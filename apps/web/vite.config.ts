import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

const gatewayUrl = process.env.GATEWAY_URL || "http://127.0.0.1:38787";

export default defineConfig({
  plugins: [vue()],
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
    proxy: {
      "/api": gatewayUrl,
      "/ws": {
        target: gatewayUrl,
        ws: true,
      },
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
  },
});
