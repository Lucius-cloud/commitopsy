import { defineConfig, devices } from "@playwright/test";

const port = 4173;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  // Names each failed test on the run's public page.
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  forbidOnly: !!process.env.CI,
  // The 3D pages can be slow on shared runners.
  retries: process.env.CI ? 2 : 0,
  timeout: process.env.CI ? 90_000 : 30_000,
  expect: { timeout: process.env.CI ? 15_000 : 5_000 },
  use: { baseURL: `http://localhost:${port}`, trace: process.env.CI ? "retain-on-failure" : "off" },
  projects: [
    {
      name: "chrome",
      // The installed Chrome, so no browser download is needed.
      use: {
        ...devices["Desktop Chrome"],
        channel: "chrome",
        // Shared runners can only draw 3D in software, which Chrome has to be told.
        launchOptions: {
          args: process.env.CI ? ["--enable-unsafe-swiftshader"] : []
        }
      }
    }
  ],
  // The API is stubbed in the browser, so only the built app is served.
  webServer: {
    command: `npx vite preview --port ${port}`,
    port,
    reuseExistingServer: false
  }
});
