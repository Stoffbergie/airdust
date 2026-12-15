import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

const port = Number(process.env.PORT ?? 5743);
const serverPort = Number(process.env.TEAMDUST_PORT ?? 4783);

export default defineConfig({
  plugins: [react({ compiler: true }), tailwindcss()],
  resolve: {
    tsconfigPaths: true,
    dedupe: ["react", "react-dom"],
  },
  server: {
    host: "localhost",
    port,
    strictPort: true,
    proxy: {
      "/ws": { target: `http://127.0.0.1:${serverPort}`, ws: true, changeOrigin: false },
      "/health": { target: `http://127.0.0.1:${serverPort}`, changeOrigin: false },
    },
  },
  css: {
    devSourcemap: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
  },
});
