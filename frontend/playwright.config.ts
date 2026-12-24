import { defineConfig } from "@playwright/test";
export default defineConfig({
  webServer: {
    command: "npx vite preview --host 127.0.0.1 --port 4399 --strictPort",
    url: "http://127.0.0.1:4399",
  },
  use: { baseURL: "http://127.0.0.1:4399", channel: "chrome" },
  testDir: "tests",
  timeout: 60000,
});
