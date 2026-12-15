import http from "node:http";

const DEMO_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AcmeCloud Pricing (boxcheck demo)</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font: 16px/21px system-ui, -apple-system, Segoe UI, sans-serif;
      background: #0d1117;
      color: #e6edf3;
    }
    .nav-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: nowrap;
      padding: 16px 24px;
      border-bottom: 1px solid #21262d;
      background: #161b22;
      position: relative;
      height: 64px;
    }
    .brand { font-weight: 700; font-size: 18px; line-height: 24px; color: #58a6ff; white-space: nowrap; }
    .nav-cta {
      background: #238636;
      color: #fff;
      border: 0;
      border-radius: 6px;
      padding: 10px 18px;
      font: 600 14px/16px Arial, sans-serif;
      white-space: nowrap;
      cursor: pointer;
    }
    .hero-section {
      padding: 40px 24px 24px;
      max-width: 980px;
      margin: 0 auto;
    }
    .hero-title {
      font-size: 36px;
      line-height: 1.15;
      margin: 0 0 12px;
    }
    .hero-sub {
      color: #8b949e;
      margin: 0 0 28px;
    }
    .pricing-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
    }
    .plan-card {
      background: #161b22;
      border: 1px solid #30363d;
      border-radius: 10px;
      padding: 20px;
    }
    .plan-card h3 { margin: 0 0 8px; font-size: 18px; line-height: 24px; }
    .price { font-size: 28px; line-height: 37px; font-weight: 700; margin-bottom: 14px; color: #79c0ff; }
    .upgrade-btn {
      background: #1f6feb;
      color: #fff;
      border: 0;
      border-radius: 6px;
      padding: 10px 14px;
      font: 600 14px/16px Arial, sans-serif;
      cursor: pointer;
    }
    .checkout-bar { max-width: 980px; margin: 28px auto; padding: 0 24px; }
    .checkout-btn {
      background: #8957e5;
      color: #fff;
      border: 0;
      border-radius: 6px;
      width: 190px;
      padding: 12px 0;
      font: 600 15px/17px Arial, sans-serif;
      white-space: nowrap;
    }
    .cookie-banner {
      display: none;
    }
    /* Classic AI-generated responsive bugs triggered at mobile <= 480px */
    @media (max-width: 480px) {
      .nav-cta {
        position: absolute;
        left: 16px;
        top: 52px;
        width: 170px;
      }
      .hero-section {
        padding-top: 8px;
      }
      .hero-title {
        font-size: 28px;
        margin-top: -12px;
      }
      .pricing-grid {
        width: 438px;
        grid-template-columns: repeat(3, 136px);
      }
      .upgrade-btn {
        width: 92px;
        overflow: hidden;
        white-space: nowrap;
      }
      .checkout-bar {
        position: relative;
        margin-top: 24px;
      }
      .cookie-banner {
        display: block;
        position: fixed;
        left: 0;
        right: 0;
        top: 392px;
        height: 74px;
        background: rgba(248, 81, 73, 0.92);
        color: #fff;
        padding: 16px 20px;
        font-weight: 600;
        z-index: 999;
      }
    }

    /* Not a bug: the headline is one line and the tagline two lines in this range with the
       font this page was drawn in. Fixing those heights keeps the phone layout, and so the
       measurements above, the same with any system font. */
    @media (min-width: 337px) and (max-width: 427px) {
      .hero-title { height: 1.15em; }
      .hero-sub { height: 42px; }
    }
  </style>
</head>
<body>
  <header class="nav-row">
    <div class="brand">AcmeCloud</div>
    <button class="nav-cta">Start Free Trial</button>
  </header>

  <main class="hero-section">
    <h1 class="hero-title">Deploy at global scale</h1>
    <p class="hero-sub">Simple transparent pricing for fast engineering teams.</p>

    <div class="pricing-grid">
      <div class="plan-card">
        <h3>Starter</h3>
        <div class="price">$19</div>
        <button class="upgrade-btn">Upgrade Starter Plan</button>
      </div>
      <div class="plan-card">
        <h3>Pro</h3>
        <div class="price">$49</div>
        <button class="upgrade-btn">Upgrade Pro Plan</button>
      </div>
      <div class="plan-card">
        <h3>Scale</h3>
        <div class="price">$149</div>
        <button class="upgrade-btn">Upgrade Scale Plan</button>
      </div>
    </div>
  </main>

  <div class="checkout-bar">
    <button class="checkout-btn">Proceed to Checkout</button>
  </div>

  <div class="cookie-banner">We use cookies to track analytics. Accept All</div>
</body>
</html>`;

// The same fixed notice in two positions. The repaired layout also moves the button
// so a stale marker copied from the first screenshot is easy to spot.
function overlayDemo(state: "blocked" | "repaired"): string {
  return `<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Studio export | Boxcheck fixture</title>
<style>
  * { box-sizing:border-box }
  body { margin:0; background:#f2f4f5; color:#182536; font:15px/1.4 system-ui,sans-serif }
  main { position:relative; margin:22px auto 0; width:min(420px, calc(100% - 40px)) }
  header { display:flex; justify-content:space-between; align-items:center; color:#495d70; font-size:13px }
  b { color:#182536; letter-spacing:.15em; font-size:12px }
  h1 { font-size:27px; margin:16px 0; letter-spacing:-.03em }
  svg { display:block; border-radius:12px; width:100%; height:130px }
  p { margin:12px 0; color:#42556b; font-size:14px }
  button { position:absolute; top:274.25px; width:100%; height:53px; border:0; border-radius:10px;
    padding:0 18px; text-align:left; background:#194ac6; color:white; font:600 16px system-ui,sans-serif }
  button::after { content:"↓"; float:right }
  aside { position:fixed; top:288px; left:calc(50% - 32px); z-index:40; padding:8px;
    width:min(196px, calc(50% + 16px)); background:#302347; border-radius:12px; box-shadow:0 5px 18px #10142d30 }
  #message { height:52px; display:flex; align-items:center; padding-left:48px;
    border-radius:6px; color:white; background:#4d396a; font-weight:600 }
  #message span { pointer-events:none }
  .repaired button { top:288.25px }
  .repaired aside { top:376px }
</style>
<body class="${state}">
  <main>
    <header><b>STUDIO</b><span>Artwork 01</span></header>
    <h1>Export artwork</h1>
    <svg viewBox="0 0 350 130" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Sunset over blue hills">
      <path fill="#ffd8ae" d="M0 0h350v130H0z"/>
      <circle cx="238" cy="55" r="36" fill="#ff825e"/>
      <path fill="#8783bd" d="M0 64Q54 8 142 59T350 52V130H0Z"/>
      <path fill="#325684" d="M0 81Q60 104 154 72T350 90V130H0Z"/>
      <path fill="#142f53" d="M0 79Q80 56 162 101T350 86V130H0Z"/>
    </svg>
    <p>Blue Hour · PNG · 1600 × 900</p>
    <button id="export" type="button">Export file</button>
  </main>
  <aside id="toast" role="status"><div id="message"><span>Draft saved</span></div></aside>
</body></html>`;
}

export function startDemoSiteServer(overlay?: "blocked" | "repaired"): Promise<{ url: string; close: () => Promise<void> }> {
  const html = overlay ? overlayDemo(overlay) : DEMO_HTML;
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to bind demo server"));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${addr.port}/`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}
