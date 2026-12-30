import { defineConfig, devices } from "@playwright/test"

import { BASE_URL } from "./e2e/env"

const CI = Boolean(process.env.CI)

export default defineConfig({
  testDir: "e2e",
  snapshotPathTemplate:
    "e2e/__screenshots__/{testFileName}/{arg}-{projectName}{ext}",
  fullyParallel: true,
  forbidOnly: CI,
  // No retries: a flaky test should fail loudly, not pass on its second try.
  retries: 0,
  workers: CI ? 4 : undefined,
  reporter: CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  globalSetup: "./e2e/setup.ts",
  globalTeardown: "./e2e/teardown.ts",
  use: {
    baseURL: BASE_URL,
    locale: "hr-HR",
    timezoneId: "Europe/Zagreb",
    // A worker would answer documents before the fixtures in e2e/test.ts can.
    // stored-pages.spec.ts allows it.
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  expect: {
    // CI shares four cores between four browsers and the Next server.
    timeout: 15_000,
    toHaveScreenshot: {
      animations: "disabled",
      caret: "hide",
      scale: "css",
      // Baselines render in the same image as every run, so pixels match
      // exactly; Playwright's default 0.2 colour tolerance let a token shift
      // from #0e51c9 to #2a63d4 through.
      threshold: 0,
    },
  },
  projects: [
    {
      name: "desktop",
      testIgnore: [
        "mobile.spec.ts",
        "phone.spec.ts",
        "script-recovery.spec.ts",
      ],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: "mobile",
      testMatch: [
        "visual.spec.ts",
        "mobile.spec.ts",
        "phone.spec.ts",
        "script-recovery.spec.ts",
      ],
      use: { ...devices["Pixel 7"] },
    },
    {
      // About a quarter of phone visitors use an iPhone.
      name: "iphone",
      testMatch: [
        "phone.spec.ts",
        "script-recovery.spec.ts",
        "stored-pages.spec.ts",
      ],
      use: { ...devices["iPhone 15"] },
    },
  ],
  webServer: {
    command: "bun e2e/serve.ts",
    url: `${BASE_URL}/robots.txt`,
    timeout: 240_000,
    // Reuse a running server only when asked to skip the build, so a normal run
    // never tests a stale build or a server started in the other fixture mode.
    reuseExistingServer: !CI && process.env.E2E_SKIP_BUILD === "1",
    stdout: "pipe",
  },
})
