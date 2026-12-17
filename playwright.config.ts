import { defineConfig, devices } from "@playwright/test";

const useBuiltApp = process.env.PLAYWRIGHT_USE_BUILT_APP === "true";

export default defineConfig({
  testDir: "./tests/e2e",
  reporter: [[process.env.CI ? "dot" : "list"], ["./tests/e2e/journey-reporter.ts"]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "on-first-retry",
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    },
  },
  globalSetup: "./tests/fixtures/smtp-mailbox.mjs",
  webServer: {
    command: `npm run ${useBuiltApp ? "start" : "dev"} -- --hostname 127.0.0.1 --port 3000`,
    url: "http://127.0.0.1:3000/login",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      AUTH_SECRET: "playwright-test-secret-playwright-test-secret",
      AUTH_URL: "http://127.0.0.1:3000",
      CREW_DATA_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      LOCAL_DATABASE_PATH: ".data/playwright.sqlite",
      POSTGRES_URL: "",
      DATABASE_URL: "",
      NODE_ENV: useBuiltApp ? "production" : "test",
      NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: "2525",
      SMTP_FROM: "ultilog@example.test",
      SMTP_SECURE: "false",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      // Tests create isolated demo sandboxes from one IP. Use the existing
      // preview quota so the full suite does not exhaust the production quota.
      VERCEL_ENV: "preview",
    },
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
});
