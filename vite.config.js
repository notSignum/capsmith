// @ts-nocheck
import { defineConfig } from "vite";
import { sveltekit } from "@sveltejs/kit/vite";
import fs from "node:fs";
import path from "node:path";

// Dev-only: serves .tools/dev-media (test video + transcript) for the browser mock mode,
// with HTTP range support so the <video> element can seek. Never part of a build.
function devMedia() {
  return {
    name: "capsmith-dev-media",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/dev-media", (req, res, next) => {
        const file = path.join(process.cwd(), ".tools", "dev-media", decodeURIComponent((req.url || "/").split("?")[0]));
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        const size = fs.statSync(file).size;
        const type = file.endsWith(".mp4") ? "video/mp4" : file.endsWith(".json") ? "application/json" : "application/octet-stream";
        const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
        if (m) {
          const start = m[1] ? +m[1] : 0;
          const end = m[2] ? +m[2] : size - 1;
          res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
          fs.createReadStream(file, { start, end }).pipe(res);
        } else {
          res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Accept-Ranges": "bytes" });
          fs.createReadStream(file).pipe(res);
        }
      });
    },
  };
}
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [sveltekit(), devMedia()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || "127.0.0.1",
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
