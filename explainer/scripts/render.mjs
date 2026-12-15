import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(ROOT, "..");
const TIMING = JSON.parse(fs.readFileSync(path.join(ROOT, "src", "timing.json"), "utf8"));

const BROWSER_CANDIDATES = [
  process.env.REMOTION_BROWSER_EXECUTABLE,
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

// Clear webpack cache when assets change
fs.rmSync(path.join(ROOT, "node_modules", ".cache"), { recursive: true, force: true });

if (isStillsOnly) {
  const stillsDir = path.join(ROOT, "stills");
  fs.mkdirSync(stillsDir, { recursive: true });

  // Compute global offsets for each chapter + end card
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
    { name: "01-hook-chat", frame: offsets[0] + 285 },
    { name: "02-hook-orchestrator", frame: offsets[0] + 415 },
    { name: "03-s2-k8s-morph", frame: offsets[1] + 290 },
    { name: "04-s2-living-doc-typing", frame: offsets[1] + 495 },
    { name: "05-s2-reconciling", frame: offsets[1] + 580 },
    { name: "06-s3-issues-queue", frame: offsets[2] + 355 },
    { name: "07-s3-safescript-live", frame: offsets[2] + 565 },
    { name: "08-s4-blocked-assigned", frame: offsets[3] + 388 },
    { name: "09-s4-granted-receipt", frame: offsets[3] + 535 },
    { name: "10-s5-ctrlk-palette", frame: offsets[4] + 132 },
    { name: "11-s5-weekly-recap", frame: offsets[4] + 315 },
    { name: "12-endcard", frame: endCardStart + 52 },
  ];

  for (const s of sampleFrames) {
    const outPath = path.join(stillsDir, `${s.name}.jpg`);
    run("npx", [
      "remotion",
      "still",
      "src/index.ts",
      "DeclareExplainer",
      outPath,
      "--frame",
      String(s.frame),
      "--image-format=jpeg",
      ...browserArgs,
    ]);
  }
  console.log(`\nRendered ${sampleFrames.length} QA stills in ${stillsDir}`);
  process.exit(0);
}

const outDir = path.join(ROOT, "out");
fs.mkdirSync(outDir, { recursive: true });
const rawMp4 = path.join(outDir, "declare-explainer-raw.mp4");
const finalMp4 = path.join(outDir, "declare-explainer.mp4");
const posterJpg = path.join(outDir, "declare-explainer-poster.jpg");

run("npx", [
  "remotion",
  "render",
  "src/index.ts",
  "DeclareExplainer",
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

// Render clean poster frame (from BrandEndCard settled lockup)
const posterFrame = TIMING.totalFrames - 22;
run("npx", [
  "remotion",
  "still",
  "src/index.ts",
  "DeclareExplainer",
  posterJpg,
  "--frame",
  String(posterFrame),
  "--image-format=jpeg",
  "--jpeg-quality=90",
  ...browserArgs,
]);

// Verify loudness and final stream info
run("ffmpeg", ["-i", finalMp4, "-af", "volumedetect", "-f", "null", "/dev/null"]);

const stat = fs.statSync(finalMp4);
console.log(`\nFinal MP4: ${finalMp4} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
console.log(`Poster JPG: ${posterJpg}`);

if (process.argv.includes("--sync-public")) {
  fs.copyFileSync(finalMp4, path.join(REPO_ROOT, "public", "declare-explainer.mp4"));
  fs.copyFileSync(posterJpg, path.join(REPO_ROOT, "public", "declare-explainer-poster.jpg"));
  console.log("Synced MP4 and poster to repo public/");
}
