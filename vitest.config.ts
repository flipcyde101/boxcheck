import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/helpers/global-setup.ts"],
    environment: "node",
    // Several test files start real browsers. Keep their launches serial on shared runners
    // rather than increasing the startup timeout or skipping browser assertions.
    fileParallelism: false,
  },
});
