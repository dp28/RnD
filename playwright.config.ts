import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  timeout: 45_000,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "android",
      use: {
        ...devices["Pixel 7"],
        launchOptions:
          existsSync("/opt/google/chrome/chrome") && !process.env.CI
            ? { executablePath: "/opt/google/chrome/chrome" }
            : {},
      },
    },
    {
      name: "iphone",
      use: {
        ...devices["iPhone 13"],
        defaultBrowserType: "webkit",
        launchOptions: process.env.RND_WEBKIT_EXECUTABLE
          ? { executablePath: process.env.RND_WEBKIT_EXECUTABLE }
          : {},
      },
    },
  ],
  webServer: [
    {
      command: "node scripts/test-api.mjs",
      url: "http://127.0.0.1:8788/health",
    },
    {
      command: "npm run preview -- --port 4173",
      url: "http://127.0.0.1:4173",
      env: { RND_TEST_API: "http://127.0.0.1:8788" },
      reuseExistingServer: false,
    },
  ],
});
