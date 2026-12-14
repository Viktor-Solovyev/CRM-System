import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";

const apiOrigin = process.env.CRM_API_ORIGIN || "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [react(), svgr()],
  server: {
    proxy: {
      "/api": {
        target: apiOrigin,
        changeOrigin: true,
        secure: false,
      },
      "/ws": {
        target: apiOrigin.replace(/^http/, "ws"),
        ws: true,
      },
    },
  },
});
