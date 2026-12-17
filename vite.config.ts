import { execSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const resolveCliBuildMeta = () => {
  let version = "0.3.1";
  try {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, "package.json"), "utf8")) as {
      version?: string;
    };
    if (typeof pkg.version === "string" && pkg.version.trim()) {
      version = pkg.version.trim();
    }
  } catch {
    // keep default version
  }
  let commit = (process.env.GITHUB_SHA ?? "").trim().slice(0, 7);
  if (!commit) {
    try {
      commit = execSync("git rev-parse --short HEAD", {
        cwd: __dirname,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      commit = "";
    }
  }
  const label = commit ? `${version} (${commit})` : version;
  return {
    version,
    commit: commit || null,
    label,
    builtAt: new Date().toISOString(),
  };
};

const stampCliSource = (
  source: string,
  meta: { version: string; commit: string | null },
): string => {
  let out = source.replace(
    /export const CLI_VERSION = "[^"]*";/,
    `export const CLI_VERSION = ${JSON.stringify(meta.version)};`,
  );
  if (meta.commit) {
    out = out.replace(
      /export const CLI_COMMIT = "[^"]*";/,
      `export const CLI_COMMIT = ${JSON.stringify(meta.commit)};`,
    );
  }
  return out;
};

const publishCliAssets = (): Plugin => {
  const cliSrc = resolve(__dirname, "cli/declare.ts");
  const skillSrc = resolve(__dirname, "skills/declare/SKILL.md");
  const outCliDir = resolve(__dirname, "dist/client/cli");
  return {
    name: "publish-cli-assets",
    closeBundle() {
      const meta = resolveCliBuildMeta();
      const stampedCli = stampCliSource(readFileSync(cliSrc, "utf8"), meta);
      mkdirSync(outCliDir, { recursive: true });
      writeFileSync(resolve(outCliDir, "dcl.ts"), stampedCli, "utf8");
      copyFileSync(skillSrc, resolve(outCliDir, "SKILL.md"));
      writeFileSync(
        resolve(outCliDir, "version.json"),
        `${JSON.stringify(meta, null, 2)}\n`,
        "utf8",
      );
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === "/cli/dcl.ts") {
          const meta = resolveCliBuildMeta();
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end(stampCliSource(readFileSync(cliSrc, "utf8"), meta));
          return;
        }
        if (req.url === "/cli/SKILL.md") {
          res.setHeader("Content-Type", "text/markdown; charset=utf-8");
          res.end(readFileSync(skillSrc, "utf8"));
          return;
        }
        if (req.url === "/cli/version.json") {
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(`${JSON.stringify(resolveCliBuildMeta(), null, 2)}\n`);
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
      "/oauth": "http://localhost:8787",
      "/hooks": "http://localhost:8787",
      "/install.sh": "http://localhost:8787",
      "/install.ps1": "http://localhost:8787",
      "/llms.txt": "http://localhost:8787",
      "/webhooks": "http://localhost:8787",
      "/tools": "http://localhost:8787",
    },
  },
});
