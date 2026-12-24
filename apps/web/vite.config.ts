import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The browser only ever talks to this origin, so session cookies stay
// first-party and the API needs no CORS. The web app takes port 4000 because
// the GitHub callback URLs already point there; the API moves to 4001.
const api = process.env.COMMITOPSY_API_URL ?? "http://localhost:4001";
const proxy = { "/api": { target: api } };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 4000, strictPort: true, proxy },
  preview: { port: 4000, strictPort: true, proxy },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/setup.ts"],
    restoreMocks: true,
    testTimeout: 30_000
  }
});
