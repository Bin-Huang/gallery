import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT_DIR = path.join(ROOT, "out");
fs.mkdirSync(OUT_DIR, { recursive: true });

const FPS = 60;
const DURATION = 20.0;
const TOTAL_FRAMES = Math.round(FPS * DURATION);
const PORT = Number(process.env.PORT || 5201);
const AUDIO_WAV = path.join(OUT_DIR, "soundtrack.wav");
const OUT_MASTER = path.join(OUT_DIR, "rainy-alley-master.mp4");
const OUT_MP4 = path.join(OUT_DIR, "rainy-alley.mp4");

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("vite server timed out");
}

async function main() {
  if (!fs.existsSync(AUDIO_WAV)) {
    throw new Error(`missing ${AUDIO_WAV}; run scripts/generate-audio.mjs first`);
  }

  const vite = spawn("pnpm", ["exec", "vite", "--port", String(PORT), "--strictPort"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    const baseUrl = `http://localhost:${PORT}`;
    await waitForServer(baseUrl);
    const browser = await chromium.launch({
      headless: true,
      args: [
        "--use-angle=metal",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--enable-gpu-rasterization",
      ],
    });

    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    await page.goto(`${baseUrl}/?clean=1&t=0`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });

    await page.evaluate(() => {
      window.__renderAtTime(8.7);
      window.__renderAtTime(0);
    });
    await page.waitForTimeout(120);

    const ffArgs = [
      "-y",
      "-f", "image2pipe",
      "-vcodec", "mjpeg",
      "-framerate", String(FPS),
      "-i", "-",
      "-i", AUDIO_WAV,
      "-c:v", "libx264",
      "-preset", "slow",
      "-crf", "16",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-b:a", "192k",
      "-shortest",
      "-movflags", "+faststart",
      OUT_MASTER,
    ];
    const ff = spawn("ffmpeg", ffArgs, { stdio: ["pipe", "ignore", "pipe"] });
    let ffErr = "";
    ff.stderr.on("data", (d) => {
      ffErr += d.toString();
    });

    const t0 = Date.now();
    for (let f = 0; f < TOTAL_FRAMES; f++) {
      const tSec = f / FPS;
      await page.evaluate((ts) => window.__renderAtTime(ts), tSec);
      const buf = await page.screenshot({ type: "jpeg", quality: 95 });
      if (!ff.stdin.write(buf)) {
        await new Promise((r) => ff.stdin.once("drain", r));
      }
      if ((f + 1) % 200 === 0 || f === TOTAL_FRAMES - 1) {
        console.log(`${f + 1}/${TOTAL_FRAMES} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      }
    }

    ff.stdin.end();
    const code = await new Promise((r) => ff.on("close", r));
    if (code !== 0) {
      console.error(ffErr.slice(-1500));
      process.exit(1);
    }

    await new Promise((resolve, reject) => {
      const ff2 = spawn("ffmpeg", [
        "-y", "-i", OUT_MASTER,
        "-vf", "scale=in_range=pc:out_range=tv,format=yuv420p",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
        "-c:v", "libx264", "-preset", "slow", "-crf", "19",
        "-maxrate", "14M", "-bufsize", "28M",
        "-c:a", "copy", "-movflags", "+faststart",
        OUT_MP4,
      ]);
      ff2.on("close", (c) => (c === 0 ? resolve() : reject(new Error("transcode failed"))));
    });

    console.log(`wrote ${OUT_MP4}`);
    await browser.close();
  } finally {
    vite.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
