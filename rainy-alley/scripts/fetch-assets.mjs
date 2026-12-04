import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const PH_DIR = path.join(ROOT, "public/ph");

const MODELS = [
  "modular_urban_apartments_facade",
  "modular_factory_facade",
  "modular_fire_escape",
  "rollershutter_door",
  "exterior_aircon_unit",
  "modular_metal_gutter",
  "modular_airduct_circular_01",
  "utility_box_01",
  "utility_box_02",
  "street_lamp_01",
  "security_light",
  "mounted_fluorescent_lights",
  "modular_electricity_poles",
  "covered_car",
  "metal_trash_can",
  "trashbag",
  "barrel_stove",
  "concrete_road_barrier",
  "water_manhole_cover",
  "fire_hydrant",
  "modular_chainlink_fence",
];

const HERO_MODELS = new Set([
  "modular_urban_apartments_facade",
  "modular_factory_facade",
  "covered_car",
]);

const ROAD_MAPS = ["Diffuse", "nor_gl", "Rough", "AO", "Displacement"];

async function fetchJson(url) {
  const res = await fetch(url, { headers: { "User-Agent": "rainy-alley-setup/0.1" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function downloadFile(url, dest) {
  if (existsSync(dest)) return false;
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const res = await fetch(url, { headers: { "User-Agent": "rainy-alley-setup/0.1" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(dest, buf);
  return true;
}

async function runPool(items, concurrency, worker) {
  let idx = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const current = idx++;
      await worker(items[current], current);
    }
  });
  await Promise.all(runners);
}

async function collectJpegs(dir, out = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await collectJpegs(full, out);
    else if (e.isFile() && full.endsWith(".jpg")) out.push(full);
  }
  return out;
}

async function optimizeTextures() {
  let sharpMod;
  try {
    sharpMod = (await import("sharp")).default;
  } catch {
    return;
  }
  const files = await collectJpegs(PH_DIR);
  let savedBytes = 0;

  await runPool(files, 4, async (file) => {
    const rel = path.relative(PH_DIR, file);
    const isRoad = rel.startsWith("textures/");
    const modelName = rel.startsWith("models/") ? rel.split(path.sep)[1] : "";
    const isHero = HERO_MODELS.has(modelName);

    const maxDim = isRoad ? 2560 : isHero ? 2048 : 1024;
    const quality = isRoad ? 80 : isHero ? 78 : 74;

    const input = await fs.readFile(file);
    const img = sharpMod(input);
    const meta = await img.metadata();
    let pipe = img;
    if ((meta.width && meta.width > maxDim) || (meta.height && meta.height > maxDim)) {
      pipe = pipe.resize(maxDim, maxDim, { fit: "inside", withoutEnlargement: true });
    }
    const out = await pipe.jpeg({ quality, mozjpeg: true }).toBuffer();
    if (out.length < input.length * 0.92) {
      await fs.writeFile(file, out);
      savedBytes += input.length - out.length;
    }
  });

  if (savedBytes > 0) {
    console.log(`optimized textures (-${(savedBytes / 1024 / 1024).toFixed(1)} MB)`);
  }
}

async function main() {
  const tasks = [];

  for (const name of MODELS) {
    const meta = await fetchJson(`https://api.polyhaven.com/files/${name}`);
    const entry = meta?.gltf?.["2k"]?.gltf;
    if (!entry) throw new Error(`missing 2k gltf entry for ${name}`);
    const dir = path.join(PH_DIR, "models", name);
    tasks.push({ url: entry.url, dest: path.join(dir, `${name}.gltf`) });
    for (const [rel, info] of Object.entries(entry.include || {})) {
      tasks.push({ url: info.url, dest: path.join(dir, rel) });
    }
  }

  const roadMeta = await fetchJson("https://api.polyhaven.com/files/cobblestone_embedded_asphalt");
  for (const key of ROAD_MAPS) {
    const url = roadMeta?.[key]?.["4k"]?.jpg?.url;
    if (!url) throw new Error(`missing 4k ${key} map for cobblestone_embedded_asphalt`);
    tasks.push({
      url,
      dest: path.join(PH_DIR, "textures/cobblestone_embedded_asphalt", `${key}.jpg`),
    });
  }

  const hdriMeta = await fetchJson("https://api.polyhaven.com/files/cobblestone_street_night");
  const hdriUrl = hdriMeta?.hdri?.["1k"]?.hdr?.url;
  if (!hdriUrl) throw new Error("missing 1k hdr for cobblestone_street_night");
  tasks.push({ url: hdriUrl, dest: path.join(PH_DIR, "hdri/cobblestone_street_night_1k.hdr") });

  let downloaded = 0;
  await runPool(tasks, 6, async (t) => {
    const didFetch = await downloadFile(t.url, t.dest);
    if (didFetch) downloaded += 1;
  });

  console.log(`assets ready (${tasks.length} files, ${downloaded} newly downloaded)`);
  await optimizeTextures();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
