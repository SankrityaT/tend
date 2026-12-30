import { defineConfig } from "vite";
export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: Number(process.env.TEND_UI_PORT ?? 5173),
    strictPort: true,
    fs: {
      deny: [".env", ".env.*", "**/.git/**", "**/.data/**", "**/research/**"],
    },
    proxy: { "/api": `http://127.0.0.1:${process.env.TEND_API_PORT ?? 4317}` },
  },
  resolve: { tsconfigPaths: true },
  build: { target: "es2022" },
  optimizeDeps: { exclude: ["@ironcalc/wasm"] },
});
