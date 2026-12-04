import {
  Scene,
  PerspectiveCamera,
  WebGLRenderer,
  Color,
  FogExp2,
  HemisphereLight,
  DirectionalLight,
  PMREMGenerator,
  Vector3,
  NoToneMapping,
  PCFSoftShadowMap,
  MathUtils,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { loadAllAlleyAssets, assembleRainyAlley } from "./alley";
import { createWetCobbleRoad, createAlleyRainAndMist } from "./weather";
import { createPostPipeline, type WipeState } from "./postfx";

const LOOP_DURATION = 20.0;

const params = new URLSearchParams(window.location.search);
if (params.get("clean") === "1") {
  document.body.classList.add("clean");
}

declare global {
  interface Window {
    __renderAtTime: (t: number) => void;
    __ready: boolean;
  }
}

const container = document.getElementById("app")!;
const loaderEl = document.getElementById("loader");
const loaderTextEl = document.getElementById("loader-text");
const loaderFillEl = document.getElementById("loader-fill");
const pillEl = document.getElementById("breakdown-pill");
const pillTextEl = document.getElementById("pill-text");

const initW = window.innerWidth || 1920;
const initH = window.innerHeight || 1080;

const renderer = new WebGLRenderer({
  antialias: false,
  powerPreference: "high-performance",
  preserveDrawingBuffer: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(initW, initH);
renderer.toneMapping = NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFSoftShadowMap;
container.prepend(renderer.domElement);

const scene = new Scene();
const baseSky = new Color(0x04070d);
scene.background = baseSky;
scene.fog = new FogExp2(0x04070d, 0.056);

const camera = new PerspectiveCamera(35, initW / initH, 0.25, 75);

const hemi = new HemisphereLight(0x1f304a, 0x06080c, 0.12);
scene.add(hemi);

const moonDir = new DirectionalLight(0x4b6d96, 0.18);
moonDir.position.set(6, 18, 8);
scene.add(moonDir);

function getDrawDims() {
  const dpr = renderer.getPixelRatio();
  return {
    w: Math.floor((window.innerWidth || 1920) * dpr),
    h: Math.floor((window.innerHeight || 1080) * dpr),
  };
}

// Closed-form integral of cosine-eased timeScale so simTime is deterministic at any tLoop
function evaluateSimClock(tLoop: number): { simTime: number; timeScale: number } {
  const t1 = 7.05;
  const r1 = 0.50;
  const t2 = t1 + r1;
  const t3 = 14.45;
  const r2 = 0.50;
  const t4 = t3 + r2;
  const sMin = 0.014;

  const rampIntegral = (u: number, dur: number, down: boolean) => {
    const sign = down ? 1.0 : -1.0;
    return dur * (sMin * u + (1.0 - sMin) * 0.5 * (u + (sign * Math.sin(Math.PI * u)) / Math.PI));
  };

  const simAtT2 = t1 + rampIntegral(1.0, r1, true);
  const simAtT3 = simAtT2 + (t3 - t2) * sMin;
  const simAtT4 = simAtT3 + rampIntegral(1.0, r2, false);

  if (tLoop <= t1) return { simTime: tLoop, timeScale: 1.0 };
  if (tLoop < t2) {
    const u = (tLoop - t1) / r1;
    const ts = sMin + (1.0 - sMin) * 0.5 * (1.0 + Math.cos(Math.PI * u));
    return { simTime: t1 + rampIntegral(u, r1, true), timeScale: ts };
  }
  if (tLoop <= t3) return { simTime: simAtT2 + (tLoop - t2) * sMin, timeScale: sMin };
  if (tLoop < t4) {
    const u = (tLoop - t3) / r2;
    const ts = sMin + (1.0 - sMin) * 0.5 * (1.0 - Math.cos(Math.PI * u));
    return { simTime: simAtT3 + rampIntegral(u, r2, false), timeScale: ts };
  }
  return { simTime: simAtT4 + (tLoop - t4), timeScale: 1.0 };
}

interface CamKnot {
  t: number;
  pos: [number, number, number];
  target: [number, number, number];
  focus: [number, number, number];
  fov: number;
}

const CAM_KNOTS: CamKnot[] = [
  { t: 0.0, pos: [-0.42, 0.88, 1.25], target: [0.15, 1.28, -8.5], focus: [0.2, 1.0, -6.2], fov: 36 },
  { t: 4.2, pos: [-0.55, 1.12, -0.75], target: [0.28, 1.45, -9.2], focus: [0.6, 1.1, -7.2], fov: 35 },
  { t: 7.15, pos: [0.68, 1.16, -2.15], target: [-0.95, 1.85, -8.8], focus: [-0.9, 1.75, -8.5], fov: 36 },
  { t: 10.1, pos: [-1.62, 2.28, -3.20], target: [0.52, 1.24, -8.2], focus: [-0.2, 1.35, -7.8], fov: 38 },
  { t: 12.9, pos: [0.48, 1.78, -2.95], target: [-0.62, 1.58, -9.1], focus: [-0.5, 1.45, -8.2], fov: 36 },
  { t: 14.85, pos: [-0.72, 1.26, -1.85], target: [-0.10, 1.25, -9.4], focus: [-0.4, 0.85, -8.2], fov: 35 },
  { t: 17.6, pos: [-0.58, 0.98, 0.15], target: [0.12, 1.26, -8.8], focus: [0.3, 1.0, -7.2], fov: 36 },
];

function evalPeriodicHermiteVec3(
  tLoop: number,
  getter: (k: CamKnot) => [number, number, number],
  out: Vector3,
): Vector3 {
  const n = CAM_KNOTS.length;
  const tension = 0.62;

  let idx = n - 1;
  for (let i = 0; i < n; i++) {
    const tA = CAM_KNOTS[i].t;
    const tB = i + 1 < n ? CAM_KNOTS[i + 1].t : LOOP_DURATION;
    if (tLoop >= tA && tLoop < tB) {
      idx = i;
      break;
    }
  }

  const knotAt = (k: number) => CAM_KNOTS[((k % n) + n) % n];
  const dtBetween = (iA: number, iB: number) => {
    let dt = knotAt(iB).t - knotAt(iA).t;
    if (dt <= 0) dt += LOOP_DURATION;
    return dt;
  };

  const velocityAt = (k: number): [number, number, number] => {
    const pPrev = getter(knotAt(k - 1));
    const pNext = getter(knotAt(k + 1));
    const span = dtBetween(k - 1, k) + dtBetween(k, k + 1);
    return [
      (tension * (pNext[0] - pPrev[0])) / span,
      (tension * (pNext[1] - pPrev[1])) / span,
      (tension * (pNext[2] - pPrev[2])) / span,
    ];
  };

  const p0 = getter(knotAt(idx));
  const p1 = getter(knotAt(idx + 1));
  const v0 = velocityAt(idx);
  const v1 = velocityAt(idx + 1);

  const segStart = knotAt(idx).t;
  const dt = dtBetween(idx, idx + 1);
  let elap = tLoop - segStart;
  if (elap < 0) elap += LOOP_DURATION;
  const u = Math.max(0, Math.min(1, elap / dt));

  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;

  out.set(
    h00 * p0[0] + h10 * (v0[0] * dt) + h01 * p1[0] + h11 * (v1[0] * dt),
    h00 * p0[1] + h10 * (v0[1] * dt) + h01 * p1[1] + h11 * (v1[1] * dt),
    h00 * p0[2] + h10 * (v0[2] * dt) + h01 * p1[2] + h11 * (v1[2] * dt),
  );
  return out;
}

function evalPeriodicScalar(tLoop: number, getter: (k: CamKnot) => number): number {
  const n = CAM_KNOTS.length;
  let idx = n - 1;
  for (let i = 0; i < n; i++) {
    const tA = CAM_KNOTS[i].t;
    const tB = i + 1 < n ? CAM_KNOTS[i + 1].t : LOOP_DURATION;
    if (tLoop >= tA && tLoop < tB) {
      idx = i;
      break;
    }
  }
  const k0 = CAM_KNOTS[idx];
  const k1 = CAM_KNOTS[(idx + 1) % n];
  const dt = (idx + 1 < n ? k1.t : LOOP_DURATION) - k0.t;
  const u = MathUtils.smoothstep((tLoop - k0.t) / dt, 0, 1);
  return MathUtils.lerp(getter(k0), getter(k1), u);
}

interface CinemaShot {
  pos: Vector3;
  target: Vector3;
  fov: number;
  focusDist: number;
  focalRange: number;
  maxBlur: number;
  roll: number;
}

const tmpP = new Vector3();
const tmpT = new Vector3();
const tmpF = new Vector3();

function evaluateCinemaCamera(tLoop: number, timeScale: number, wipeActive: number): CinemaShot {
  evalPeriodicHermiteVec3(tLoop, (k) => k.pos, tmpP);
  evalPeriodicHermiteVec3(tLoop, (k) => k.target, tmpT);
  evalPeriodicHermiteVec3(tLoop, (k) => k.focus, tmpF);
  const fov = evalPeriodicScalar(tLoop, (k) => k.fov);

  const w1 = (2 * Math.PI) / LOOP_DURATION;
  const handheldWeight = 0.25 + 0.75 * timeScale;
  const swayX = (Math.sin(tLoop * w1 * 3) * 0.028 + Math.sin(tLoop * w1 * 7) * 0.01) * handheldWeight;
  const swayY = (Math.cos(tLoop * w1 * 4) * 0.022 + Math.sin(tLoop * w1 * 9) * 0.008) * handheldWeight;
  const roll = Math.sin(tLoop * w1 * 3 + 0.8) * 0.009 * handheldWeight;

  tmpP.x += swayX;
  tmpP.y += swayY;
  tmpT.x += swayX * 0.5;
  tmpT.y += swayY * 0.6;

  const maxBlur = MathUtils.lerp(0.0062, 0.0020, wipeActive);
  const focalRange = MathUtils.lerp(5.5, 11.0, wipeActive);

  return {
    pos: tmpP,
    target: tmpT,
    fov,
    focusDist: tmpP.distanceTo(tmpF),
    focalRange,
    maxBlur,
    roll,
  };
}

function evaluateBreakdownWipe(tLoop: number): WipeState {
  if (tLoop < 7.95 || tLoop > 13.55) {
    if (pillEl) {
      pillEl.style.opacity = "0";
      pillEl.style.transform = "translateY(-4px)";
    }
    return { active: 0, wipeIn: -0.2, wipeOut: -0.2 };
  }

  const wipeIn = MathUtils.smoothstep(tLoop, 8.05, 9.35) * 1.16 - 0.08;
  const wipeOut = MathUtils.smoothstep(tLoop, 11.75, 13.20) * 1.16 - 0.08;

  const pillAlpha =
    MathUtils.smoothstep(tLoop, 8.05, 8.32) * (1.0 - MathUtils.smoothstep(tLoop, 12.90, 13.22));
  if (pillEl && pillTextEl) {
    pillEl.style.opacity = pillAlpha.toFixed(3);
    pillEl.style.transform = `translateY(${((1.0 - pillAlpha) * -4.0).toFixed(2)}px)`;
    pillTextEl.textContent =
      tLoop < 11.75
        ? "THREE.JS WebGL2 · LIVE 3D WIREFRAME + GTAO"
        : "THREE.JS WebGL2 · RESTORING 4K WET PBR";
  }

  const active =
    MathUtils.smoothstep(tLoop, 7.95, 8.05) * (1.0 - MathUtils.smoothstep(tLoop, 13.25, 13.45));

  return { active, wipeIn, wipeOut };
}

async function boot() {
  const loaded = await loadAllAlleyAssets((done, total) => {
    if (loaderTextEl) loaderTextEl.textContent = `LOADING ASSETS · ${done} / ${total}`;
    if (loaderFillEl) loaderFillEl.style.width = `${Math.round((done / total) * 100)}%`;
  });

  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(loaded.hdriTex);
  scene.environment = envRT.texture;
  loaded.hdriTex.dispose();
  pmrem.dispose();

  const alley = assembleRainyAlley(loaded);
  scene.add(alley.root);

  const dims = getDrawDims();
  const postfx = createPostPipeline(renderer, scene, camera, dims.w, dims.h);

  const wetRoad = createWetCobbleRoad({
    width: postfx.sceneWidth,
    height: postfx.sceneHeight,
    ...loaded.roadMaps,
  });
  scene.add(wetRoad.roadMesh);

  const weather = createAlleyRainAndMist(22000);
  scene.add(weather.rainMesh);
  scene.add(weather.mistMesh);

  const hideInAO = [...alley.transparentExcludeAO, weather.rainMesh, weather.mistMesh];

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.enabled = false;

  let currentTime = params.has("t") ? parseFloat(params.get("t")!) : 0;
  let isPlaying = !params.has("t");
  let useCinemaCam = true;

  const scrubEl = document.getElementById("scrub") as HTMLInputElement | null;
  const timeLabelEl = document.getElementById("time-label");
  const btnPlay = document.getElementById("btn-play");
  const btnCam = document.getElementById("btn-cam");

  function renderAtTime(tSeconds: number) {
    const tLoop = ((tSeconds % LOOP_DURATION) + LOOP_DURATION) % LOOP_DURATION;
    const { simTime, timeScale } = evaluateSimClock(tLoop);
    const wipe = evaluateBreakdownWipe(tLoop);

    const { anchors, lightning } = alley.update(simTime);

    scene.background = baseSky.clone().lerp(new Color(0x1f2e46), lightning * 0.75);
    hemi.intensity = 0.12 + lightning * 1.4;
    moonDir.intensity = 0.18 + lightning * 2.6;

    let focusDist = 7.5;
    let focalRange = 5.5;
    let maxBlur = 0.0062;

    if (useCinemaCam) {
      const shot = evaluateCinemaCamera(tLoop, timeScale, wipe.active);
      camera.position.copy(shot.pos);
      camera.up.set(Math.sin(shot.roll), Math.cos(shot.roll), 0);
      camera.lookAt(shot.target);
      if (Math.abs(camera.fov - shot.fov) > 1e-4) {
        camera.fov = shot.fov;
        camera.updateProjectionMatrix();
      }
      focusDist = shot.focusDist;
      focalRange = shot.focalRange;
      maxBlur = shot.maxBlur;
    } else {
      camera.up.set(0, 1, 0);
      controls.update();
      focusDist = camera.position.distanceTo(controls.target);
    }

    wetRoad.update(simTime, camera, anchors, lightning);
    weather.update(simTime, camera, anchors, lightning, timeScale);

    wetRoad.renderReflection(renderer, scene, camera, [weather.rainMesh, weather.mistMesh]);
    postfx.render(tSeconds, focusDist, focalRange, maxBlur, hideInAO, wipe);

    if (scrubEl && isPlaying) scrubEl.value = tLoop.toFixed(2);
    if (timeLabelEl) timeLabelEl.textContent = `${tLoop.toFixed(1).padStart(4, "0")}s`;
  }

  window.__renderAtTime = (t: number) => {
    isPlaying = false;
    currentTime = t;
    renderAtTime(t);
  };

  btnPlay?.addEventListener("click", () => {
    isPlaying = !isPlaying;
    btnPlay.textContent = isPlaying ? "PLAY" : "PAUSED";
    btnPlay.classList.toggle("active", isPlaying);
  });

  scrubEl?.addEventListener("input", () => {
    isPlaying = false;
    if (btnPlay) {
      btnPlay.textContent = "PAUSED";
      btnPlay.classList.remove("active");
    }
    currentTime = parseFloat(scrubEl.value);
    renderAtTime(currentTime);
  });

  btnCam?.addEventListener("click", () => {
    useCinemaCam = !useCinemaCam;
    controls.enabled = !useCinemaCam;
    if (!useCinemaCam) {
      controls.target.set(0, 1.4, -7.5);
      controls.update();
    }
    btnCam.textContent = useCinemaCam ? "CINEMA CAM" : "FREE CAM";
    btnCam.classList.toggle("active", !useCinemaCam);
  });

  window.addEventListener("resize", () => {
    const w = window.innerWidth || 1920;
    const h = window.innerHeight || 1080;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    const sz = getDrawDims();
    postfx.setSize(sz.w, sz.h);
    wetRoad.setSize(postfx.sceneWidth, postfx.sceneHeight);
    if (!isPlaying) renderAtTime(currentTime);
  });

  renderAtTime(currentTime);
  loaderEl?.classList.add("hidden");
  window.__ready = true;

  let lastMs = performance.now();
  function animate(nowMs: number) {
    requestAnimationFrame(animate);
    const dt = Math.min((nowMs - lastMs) / 1000, 0.05);
    lastMs = nowMs;
    if (isPlaying) {
      currentTime += dt;
      renderAtTime(currentTime);
    } else if (!useCinemaCam) {
      renderAtTime(currentTime);
    }
  }
  requestAnimationFrame(animate);
}

boot().catch((err) => {
  console.error(err);
});
