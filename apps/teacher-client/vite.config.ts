import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Same-origin API in development; no CORS surface.
    proxy: { "/v1": "http://127.0.0.1:8000" },
  },
  build: { target: "es2019", sourcemap: false },
});
