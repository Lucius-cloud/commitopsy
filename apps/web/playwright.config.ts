import { defineConfig, devices } from "@playwright/test";

const port = 4173;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Shared runners have no graphics card, so the 3D pages can be slow there.
  retries: process.env.CI ? 2 : 0,
  use: { baseURL: `http://localhost:${port}`, trace: process.env.CI ? "retain-on-failure" : "off" },
  projects: [
    {
      name: "chrome",
      // The installed Chrome, so no browser download is needed.
      use: { ...devices["Desktop Chrome"], channel: "chrome" }
    }
  ],
  // The API is stubbed in the browser, so only the built app is served.
  webServer: {
    command: `npx vite preview --port ${port}`,
    port,
    reuseExistingServer: false
  }
});
