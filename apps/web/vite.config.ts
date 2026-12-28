import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the API runs separately (apps/api, port 5181); in production
// the API serves the built app itself.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5182,
    strictPort: true,
    proxy: { "^/(t/[^/]+/)?api/": "http://127.0.0.1:5181" },
  },
});
