// Cross-platform probe for boxcheck. Runs on any machine with Node 24, git-free.
// Downloads boxcheck source at an exact commit from GitHub, builds it, runs its tests
// and its demo with every browser it is given, runs the published package's demo too,
// and prints one machine-readable line per result:  BXRESULT {json}  then  BXDONE.
// Usage: node probe.mjs <platform-label> <commit-sha> [browser path;browser path] [published version]
// Browsers: absolute paths separated by ";", or "auto" to let boxcheck find one.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [label = 'unknown', sha, browsersArg = 'auto', published = '0.1.1'] = process.argv.slice(2);
if (!/^[0-9a-f]{40}$/.test(sha || '')) { console.error('need a 40-character commit sha'); process.exit(2); }
const t00 = Date.now();
const emit = (o) => console.log('BXRESULT ' + JSON.stringify({ platform: label, ...o }));
const say = (m) => console.log(`[probe ${label}] ${m} | ${((Date.now() - t00) / 1000).toFixed(0)}s`);
const win = process.platform === 'win32';
const npm = win ? 'npm.cmd' : 'npm';
const npx = win ? 'npx.cmd' : 'npx';
const run = (cmd, args, opts = {}) => {
  // .cmd files need a shell on Windows; quote arguments with spaces ourselves in that case.
  const sh = win && /\.cmd$/.test(cmd);
  const a = sh ? args.map((x) => (/[\s&()]/.test(x) ? `"${x}"` : x)) : args;
  const r = spawnSync(cmd, a, { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26, timeout: opts.timeout ?? 300000, cwd: opts.cwd, shell: sh, env: { ...process.env, ...(opts.env || {}) } });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), stdout: r.stdout || '', err: r.error ? String(r.error.message) : null };
};

function browserVersion(exe) {
  if (!exe || exe === 'auto') return null;
  if (win) { const r = run('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.ProductVersion`]); return r.out.trim() || null; }
  const r = run(exe, ['--version'], { timeout: 30000 }); return r.out.trim().split('\n').pop() || null;
}

// Parse the plain terminal report.
function parseTerminal(out) {
  const m = /\[390x844\] (\d+) issue/.exec(out);
  const desk = /\[1440x900\] ✓ clean \((\d+) elements\)/.exec(out);
  const rows = [...out.matchAll(/•\s+(\S+)\s+(.*?) \((.*?)\)(?: \| line (\d+))?/g)].map((x) => ({ kind: x[1], el: x[2].slice(0, 80), metric: x[3], line: x[4] ? Number(x[4]) : null }));
  const first = out.split('\n')[0];
  return { mobile: m ? Number(m[1]) : (/0 defect/.test(first) ? 0 : null), desktopClean: !!desk, desktopElements: desk ? Number(desk[1]) : null, rows };
}
function parseJson(out) {
  try { const j = JSON.parse(out.slice(out.indexOf('{'))); return { totalDefects: j.totalDefects, entries: j.defects.map((d) => d.kind + (d.count ? 'x' + d.count : '')), truncated: j.truncated ?? 0, bytes: Buffer.byteLength(out.trim()) }; }
  catch (e) { return { parseError: String(e.message).slice(0, 120) }; }
}

const work = mkdtempSync(path.join(os.tmpdir(), 'bxprobe-'));
emit({ step: 'env', os: `${os.type()} ${os.release()}`, arch: process.arch, node: process.version, cpus: os.cpus().length, memGB: Math.round(os.totalmem() / 2 ** 30) });

// 1. Source at the exact commit.
say(`downloading ${sha.slice(0, 7)}`);
const tgz = path.join(work, 'src.tgz');
const res = await fetch(`https://codeload.github.com/flipcyde101/boxcheck/tar.gz/${sha}`);
if (!res.ok) { emit({ step: 'source', ok: false, status: res.status }); console.log('BXDONE'); process.exit(1); }
writeFileSync(tgz, Buffer.from(await res.arrayBuffer()));
// On Windows use the system tar (bsdtar); a GNU tar from Git reads "C:" as a remote host.
const tarExe = win && existsSync('C:/Windows/System32/tar.exe') ? 'C:/Windows/System32/tar.exe' : 'tar';
const x = run(tarExe, ['-xzf', tgz, '-C', work]);
const src = path.join(work, readdirSync(work).find((d) => d.startsWith('boxcheck-')) || '');
emit({ step: 'source', ok: x.code === 0 && existsSync(path.join(src, 'package.json')), sha });

// 2. Install, typecheck, build, test.
say('npm ci');
const ci = run(npm, ['ci', '--no-audit', '--no-fund'], { cwd: src, timeout: 600000 });
emit({ step: 'npm-ci', ok: ci.code === 0, tail: ci.code === 0 ? undefined : ci.out.slice(-600) });
const tc = run(npm, ['run', 'typecheck'], { cwd: src });
const bd = run(npm, ['run', 'build'], { cwd: src });
emit({ step: 'build', typecheck: tc.code === 0, build: bd.code === 0, tail: bd.code === 0 ? undefined : bd.out.slice(-600) });
const cli = path.join(src, 'dist', 'cli.js');
const ver = run(process.execPath, [cli, '--version']);
emit({ step: 'version', code: ver.code, out: ver.out.trim().slice(0, 80) });

const browsers = browsersArg.split(';').map((s) => s.trim()).filter(Boolean).filter((b) => {
  if (b === 'auto' || existsSync(b)) return true;
  emit({ step: 'browser-missing', browser: b }); return false;
});
for (const b of browsers) {
  const extra = b === 'auto' ? [] : ['--chrome-path', b];
  const name = b === 'auto' ? 'auto' : path.basename(path.dirname(b)) + '/' + path.basename(b);
  const bv = browserVersion(b);
  say(`demo with ${name}`);
  const t = run(process.execPath, [cli, '--demo', ...extra], { timeout: 120000 });
  emit({ step: 'demo-branch', browser: name, browserVersion: bv, exit: t.code, ...parseTerminal(t.out), firstLine: t.out.split('\n')[0].replace(/127\.0\.0\.1:\d+/, '127.0.0.1:PORT').replace(/\d+ms/, 'Nms').slice(0, 160), error: t.code > 1 ? t.out.slice(-400) : undefined });
  const j = run(process.execPath, [cli, '--demo', '--json', ...extra], { timeout: 120000 });
  emit({ step: 'json-branch', browser: name, exit: j.code, ...parseJson(j.stdout) });
  say(`published ${published} with ${name}`);
  const p = run(npx, ['-y', `boxcheck@${published}`, '--demo', ...extra], { cwd: work, timeout: 300000 });
  emit({ step: 'demo-published', version: published, browser: name, exit: p.code, ...parseTerminal(p.out), error: p.code > 1 ? p.out.slice(-400) : undefined });
}

// 3. The test suite (uses whatever browser boxcheck finds first).
say('npm test');
const tst = run(npm, ['test'], { cwd: src, timeout: 900000, env: { CI: 'true' } });
const clean = tst.out.replace(/\x1b\[[0-9;]*m/g, '');
const tests = /Tests\s+(?:(\d+) failed \| )?(\d+) passed(?: \((\d+)\))?/.exec(clean);
const failed = [...clean.matchAll(/(?:×|FAIL)\s+(tests\/\S+.*?)(?:\n|$)/g)].map((m) => m[1].slice(0, 160));
emit({ step: 'tests', exit: tst.code, passed: tests ? Number(tests[2]) : null, failed: tests && tests[1] ? Number(tests[1]) : 0, failures: [...new Set(failed)].slice(0, 8) });
say('done');
console.log('BXDONE');
