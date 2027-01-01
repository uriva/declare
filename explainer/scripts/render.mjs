import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(ROOT, "..");
const videoArg =
  process.argv.find((a) => a.startsWith("--video="))?.slice("--video=".length) ?? "main";
const TIMING = JSON.parse(
  fs.readFileSync(
    path.join(
      ROOT,
      "src",
      videoArg === "outliving" ? "timing-outliving.json" : "timing.json",
    ),
    "utf8",
  ),
);

const BROWSER_CANDIDATES = [
  process.env.REMOTION_BROWSER_EXECUTABLE,
  "/home/uri/.cache/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-linux64/chrome-headless-shell",
  "/root/.cache/ms-playwright/chromium_headless_shell-1200/chrome-headless-shell-linux64/chrome-headless-shell",
  "/root/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome",
].filter(Boolean);

const browserExecutable = BROWSER_CANDIDATES.find((p) => fs.existsSync(p));
const browserArgs = browserExecutable ? ["--browser-executable", browserExecutable] : [];

function run(cmd, args, opts = {}) {
  console.log(`$ ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { cwd: ROOT, stdio: "inherit", ...opts });
}

const isStillsOnly = process.argv.includes("--stills");
const syncPublic = process.argv.includes("--sync-public");
const themeArg =
  process.argv.find((a) => a.startsWith("--theme="))?.slice("--theme=".length) ?? "both";

const TARGETS =
  videoArg === "outliving"
    ? {
        dark: {
          mode: "dark",
          composition: "OutlivingExplainer",
          mp4Name: "declare-outliving-harnesses-explainer.mp4",
          posterName: "declare-outliving-harnesses-explainer-poster.jpg",
          stillsSubdir: "outliving-dark",
        },
        light: {
          mode: "light",
          composition: "OutlivingExplainerLight",
          mp4Name: "declare-outliving-harnesses-explainer-light.mp4",
          posterName: "declare-outliving-harnesses-explainer-light-poster.jpg",
          stillsSubdir: "outliving-light",
        },
      }
    : {
        dark: {
          mode: "dark",
          composition: "DeclareExplainer",
          mp4Name: "declare-explainer.mp4",
          posterName: "declare-explainer-poster.jpg",
          stillsSubdir: "dark",
        },
        light: {
          mode: "light",
          composition: "DeclareExplainerLight",
          mp4Name: "declare-explainer-light.mp4",
          posterName: "declare-explainer-light-poster.jpg",
          stillsSubdir: "light",
        },
      };

const selectedTargets =
  themeArg === "dark"
    ? [TARGETS.dark]
    : themeArg === "light"
      ? [TARGETS.light]
      : [TARGETS.dark, TARGETS.light];

// Clear webpack cache when assets change
fs.rmSync(path.join(ROOT, "node_modules", ".cache"), { recursive: true, force: true });

if (isStillsOnly) {
  const t = TIMING.transitionFrames;
  const endT = TIMING.endCardTransitionFrames;
  const offsets = [];
  let cursor = 0;
  for (let i = 0; i < TIMING.scenes.length; i++) {
    offsets.push(cursor);
    cursor += TIMING.scenes[i].durationFrames - (i === TIMING.scenes.length - 1 ? endT : t);
  }
  const endCardStart = cursor;

  const sampleFrames = [
    { name: "01a-s1-flow-email", frame: offsets[0] + 110 },
    { name: "01b-s1-mobile-typing", frame: offsets[0] + 235 },
    { name: "01c-s1-wall-tldr-typing", frame: offsets[0] + 485 },
    { name: "01d-s1-orchestrator", frame: offsets[0] + 680 },
    { name: "02a-s2-chores-only", frame: offsets[1] + 135 },
    { name: "02b-s2-wiki-card", frame: offsets[1] + 275 },
    { name: "02c-s2-claire-cards", frame: offsets[1] + 595 },
    { name: "03a-s3-chat-vs-issue", frame: offsets[2] + 345 },
    { name: "03b-s3-issues-metrics", frame: offsets[2] + 595 },
    { name: "04a-s4-initiative-flip", frame: offsets[3] + 125 },
    { name: "04b-s4-vault-receipt", frame: offsets[3] + 520 },
    { name: "05a-s5-ctrlk-typing", frame: offsets[4] + 92 },
    { name: "05b-s5-log-usage", frame: offsets[4] + 360 },
    { name: "06-endcard", frame: endCardStart + 52 },
  ];

  for (const target of selectedTargets) {
    const stillsDir = path.join(ROOT, "stills", target.stillsSubdir);
    fs.mkdirSync(stillsDir, { recursive: true });
    for (const s of sampleFrames) {
      const outPath = path.join(stillsDir, `${s.name}.jpg`);
      run("npx", [
        "remotion",
        "still",
        "src/index.ts",
        target.composition,
        outPath,
        "--frame",
        String(s.frame),
        "--image-format=jpeg",
        ...browserArgs,
      ]);
    }
    console.log(`\nRendered ${sampleFrames.length} ${target.mode} QA stills in ${stillsDir}`);
  }
  process.exit(0);
}

const outDir = path.join(ROOT, "out");
fs.mkdirSync(outDir, { recursive: true });

for (const target of selectedTargets) {
  const rawMp4 = path.join(outDir, `${target.mode}-raw.mp4`);
  const finalMp4 = path.join(outDir, target.mp4Name);
  const posterJpg = path.join(outDir, target.posterName);

  run("npx", [
    "remotion",
    "render",
    "src/index.ts",
    target.composition,
    rawMp4,
    "--codec=h264",
    "--pixel-format=yuv420p",
    "--crf=22",
    "--concurrency=4",
    ...browserArgs,
  ]);

  // Final mastering pass: standard yuv420p + loudness-normalized AAC (-16 LUFS, -1.5 dBTP) + faststart
  run("ffmpeg", [
    "-y",
    "-i", rawMp4,
    "-c:v", "libx264",
    "-preset", "medium",
    "-crf", "21",
    "-pix_fmt", "yuv420p",
    "-af", "loudnorm=I=-16:TP=-1.5:LRA=9",
    "-c:a", "aac",
    "-b:a", "192k",
    "-ar", "48000",
    "-movflags", "+faststart",
    finalMp4,
  ]);

  // Render clean poster frame from BrandEndCard settled lockup
  const posterFrame = TIMING.totalFrames - 22;
  run("npx", [
    "remotion",
    "still",
    "src/index.ts",
    target.composition,
    posterJpg,
    "--frame",
    String(posterFrame),
    "--image-format=jpeg",
    "--jpeg-quality=90",
    ...browserArgs,
  ]);

  const stat = fs.statSync(finalMp4);
  console.log(`\nFinal ${target.mode} MP4: ${finalMp4} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
  console.log(`Poster JPG: ${posterJpg}`);

  if (syncPublic) {
    fs.copyFileSync(finalMp4, path.join(REPO_ROOT, "public", target.mp4Name));
    fs.copyFileSync(posterJpg, path.join(REPO_ROOT, "public", target.posterName));
    console.log(`Synced ${target.mp4Name} and ${target.posterName} to repo public/`);
  }
}
