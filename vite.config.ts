import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const publishCliAssets = (): Plugin => {
  const cliSrc = resolve(__dirname, "cli/declare.ts");
  const skillSrc = resolve(__dirname, "skills/declare/SKILL.md");
  const outCliDir = resolve(__dirname, "dist/client/cli");
  return {
    name: "publish-cli-assets",
    closeBundle() {
      mkdirSync(outCliDir, { recursive: true });
      copyFileSync(cliSrc, resolve(outCliDir, "dcl.ts"));
      copyFileSync(skillSrc, resolve(outCliDir, "SKILL.md"));
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === "/cli/dcl.ts") {
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end(readFileSync(cliSrc, "utf8"));
          return;
        }
        if (req.url === "/cli/SKILL.md") {
          res.setHeader("Content-Type", "text/markdown; charset=utf-8");
          res.end(readFileSync(skillSrc, "utf8"));
          return;
        }
        next();
      });
    },
  };
};

export default defineConfig({
  plugins: [react(), tailwindcss(), publishCliAssets()],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": "http://localhost:8787",
      "/auth": "http://localhost:8787",
      "/hooks": "http://localhost:8787",
      "/install.sh": "http://localhost:8787",
      "/install.ps1": "http://localhost:8787",
      "/llms.txt": "http://localhost:8787",
      "/webhooks": "http://localhost:8787",
      "/tools": "http://localhost:8787",
    },
  },
});
