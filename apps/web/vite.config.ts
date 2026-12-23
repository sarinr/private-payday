import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Cross-origin isolation, so bb.js can prove with threads (SharedArrayBuffer).
// The same headers are served in production by public/_headers.
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  plugins: [react()],
  server: { headers: isolation, fs: { allow: ["../.."] } },
  preview: { headers: isolation },
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: false },
  optimizeDeps: { exclude: ["@aztec/bb.js"] },
  define: { "process.env.NODE_DEBUG": "false" },
});
