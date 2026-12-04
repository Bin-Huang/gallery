import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT_WAV = path.join(ROOT, "out/soundtrack.wav");
fs.mkdirSync(path.dirname(OUT_WAV), { recursive: true });

const SR = 44100;
const DURATION = 20.0;
const N = Math.floor(SR * DURATION);

const left = new Float32Array(N);
const right = new Float32Array(N);

let seed = 20261205;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function white() {
  return rand() * 2 - 1;
}
function smoothstep(x, e0, e1) {
  const u = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return u * u * (3 - 2 * u);
}

function liveSpeedEnv(t) {
  if (t <= 7.05) return 1.0;
  if (t < 7.55) return 0.5 * (1.0 + Math.cos((Math.PI * (t - 7.05)) / 0.50));
  if (t <= 14.45) return 0.0;
  if (t < 14.95) return 0.5 * (1.0 - Math.cos((Math.PI * (t - 14.45)) / 0.50));
  return 1.0;
}

for (let ch = 0; ch < 2; ch++) {
  const buf = ch === 0 ? left : right;
  const M = N + SR;
  const rawHi = new Float32Array(M);
  const rawLo = new Float32Array(M);
  let b0 = 0, b1 = 0, b2 = 0, lpHi = 0, lpLo = 0;
  for (let i = 0; i < M; i++) {
    const w = white();
    b0 = 0.9976 * b0 + w * 0.028;
    b1 = 0.9845 * b1 + w * 0.034;
    b2 = 0.9440 * b2 + w * 0.050;
    const pink = b0 + b1 + b2 + w * 0.075;
    lpHi += 0.25 * (pink - lpHi);
    lpLo += 0.018 * (pink - lpLo);
    const t = (i % N) / SR;
    const gust = 0.88 + 0.12 * Math.sin((t / DURATION) * Math.PI * 4 + ch * 1.3);
    rawHi[i] = lpHi * 0.21 * gust;
    rawLo[i] = lpLo * 0.34 * gust;
  }
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const live = liveSpeedEnv(t);
    const hi = i < SR ? rawHi[i] * (i / SR) + rawHi[N + i] * (1 - i / SR) : rawHi[i];
    const lo = i < SR ? rawLo[i] * (i / SR) + rawLo[N + i] * (1 - i / SR) : rawLo[i];
    buf[i] += hi * (0.04 + 0.96 * live) + lo * (1.0 - live) * 0.85;
  }
}

for (let i = 0; i < N; i++) {
  const t = i / SR;
  const live = liveSpeedEnv(t);
  const hum =
    (Math.sin(2 * Math.PI * 120 * t) * 0.6 + Math.sin(2 * Math.PI * 240 * t) * 0.25) *
    0.004 *
    (0.35 + 0.65 * live);
  left[i] += hum * 0.8;
  right[i] += hum * 0.25;

  const btEnv = 1.0 - live;
  if (btEnv > 0.001) {
    const sub =
      Math.sin(2 * Math.PI * 46.25 * t) * 0.052 +
      Math.sin(2 * Math.PI * 92.5 * t + 0.4) * 0.018;
    const airL = Math.sin(2 * Math.PI * 277.18 * t + Math.sin(t * 1.7) * 0.25) * 0.0055;
    const airR = Math.sin(2 * Math.PI * 278.0 * t + Math.cos(t * 1.5) * 0.25) * 0.0055;
    left[i] += (sub + airL) * btEnv;
    right[i] += (sub + airR) * btEnv;
  }
}

for (let d = 0; d < 240; d++) {
  const t0 = rand() * (DURATION - 0.12);
  const live = liveSpeedEnv(t0);
  if (live < 0.35) continue;
  const idx0 = Math.floor(t0 * SR);
  const kind = rand();
  if (kind < 0.55) {
    const freq = 720 + rand() * 1400;
    const pan = 0.2 + rand() * 0.6;
    const amp = (0.011 + rand() * 0.018) * live;
    for (let k = 0; k < Math.floor(0.04 * SR) && idx0 + k < N; k++) {
      const dt = k / SR;
      const s = Math.sin(2 * Math.PI * (freq * dt + 140 * dt * dt)) * Math.exp(-dt * 80) * amp;
      left[idx0 + k] += s * (1 - pan);
      right[idx0 + k] += s * pan;
    }
  } else if (kind < 0.82) {
    const freq = 155 + rand() * 95;
    const amp = (0.016 + rand() * 0.018) * live;
    for (let k = 0; k < Math.floor(0.05 * SR) && idx0 + k < N; k++) {
      const dt = k / SR;
      const s = (Math.sin(2 * Math.PI * freq * dt) + white() * 0.35) * Math.exp(-dt * 95) * amp;
      left[idx0 + k] += s * 0.28;
      right[idx0 + k] += s * 0.72;
    }
  } else {
    const freq = 1180 + rand() * 620;
    const amp = (0.010 + rand() * 0.014) * live;
    for (let k = 0; k < Math.floor(0.06 * SR) && idx0 + k < N; k++) {
      const dt = k / SR;
      const s =
        (Math.sin(2 * Math.PI * freq * dt) + 0.4 * Math.sin(2 * Math.PI * freq * 1.52 * dt)) *
        Math.exp(-dt * 65) *
        amp;
      left[idx0 + k] += s * 0.78;
      right[idx0 + k] += s * 0.22;
    }
  }
}

function addCarSweep(tStart, dur, leftToRight) {
  let tireLP = 0, engLP = 0;
  const iStart = Math.floor(tStart * SR);
  const iEnd = Math.floor((tStart + dur) * SR);
  for (let i = iStart; i < iEnd && i < N; i++) {
    const t = i / SR;
    const u = (t - tStart) / dur;
    const env = Math.pow(Math.sin(u * Math.PI), 1.6);
    const rawPan = leftToRight ? 0.15 + u * 0.7 : 0.85 - u * 0.7;
    const pan = Math.max(0.12, Math.min(0.88, rawPan));
    const doppler = 1.08 - u * 0.16;
    const w = white();
    tireLP += (0.12 + env * 0.14) * (w - tireLP);
    engLP += 0.025 * (w - engLP);
    const engine =
      Math.sin(2 * Math.PI * 68 * doppler * t) * 0.5 +
      Math.sin(2 * Math.PI * 136 * doppler * t) * 0.25;
    const sig = (tireLP * 0.11 + engLP * 0.08 + engine * 0.016) * env;
    left[i] += sig * (1 - pan);
    right[i] += sig * pan;
  }
}
addCarSweep(2.8, 3.5, true);
addCarSweep(15.45, 3.7, false);

{
  const iStart = Math.floor(6.32 * SR);
  const len = Math.floor(2.6 * SR);
  let sub1 = 0, sub2 = 0;
  for (let k = 0; k < len && iStart + k < N; k++) {
    const dt = k / SR;
    const t = (iStart + k) / SR;
    const rate = 0.25 + 0.75 * liveSpeedEnv(t);
    const w = white();
    sub1 += 0.018 * rate * (w - sub1);
    sub2 += 0.012 * rate * (sub1 - sub2);
    const swell =
      (Math.exp(-Math.pow((dt - 0.22) * 4.2, 2.0)) * 0.95 +
        Math.exp(-Math.pow((dt - 0.65) * 2.0, 2.0)) * 0.6) *
      Math.exp(-dt * 0.9);
    const rumble = (sub2 * 2.3 + Math.sin(2 * Math.PI * 42 * dt) * 0.04) * swell * 0.34;
    left[iStart + k] += rumble * 0.54;
    right[iStart + k] += rumble * 0.46;
  }
}

{
  const i0 = Math.floor(6.82 * SR);
  const len = Math.floor(0.45 * SR);
  let prev = 0;
  for (let k = 0; k < len && i0 + k < N; k++) {
    const dt = k / SR;
    const t = (i0 + k) / SR;
    const live = liveSpeedEnv(t);
    const w = white();
    const hp = w - prev * 0.84;
    prev = w;
    const stutter = Math.sin(dt * 155) > -0.12 ? 1.0 : 0.22;
    const buzz =
      Math.sin(2 * Math.PI * 120 * dt) * 0.5 +
      Math.sin(2 * Math.PI * 240 * dt) * 0.35 +
      Math.sin(2 * Math.PI * 480 * dt) * 0.2;
    const env = Math.exp(-dt * 5.5) * stutter * (0.15 + 0.85 * live);
    const s = (hp * 0.65 + buzz * 0.48) * env * 0.155;
    left[i0 + k] += s * 0.68;
    right[i0 + k] += s * 0.32;
  }

  const iDrop = Math.floor(7.04 * SR);
  const lenDrop = Math.floor(0.78 * SR);
  let phase = 0;
  for (let k = 0; k < lenDrop && iDrop + k < N; k++) {
    const u = k / lenDrop;
    const freq = 36 + 142 * Math.pow(1.0 - u, 2.3);
    phase += (2 * Math.PI * freq) / SR;
    const env = smoothstep(u, 0.0, 0.08) * Math.pow(1.0 - u, 1.25);
    const s = (Math.sin(phase) * 0.8 + Math.sin(phase * 2.0) * 0.22) * env * 0.22;
    left[iDrop + k] += s;
    right[iDrop + k] += s;
  }
}

function addLaserWipeSweep(tStart, dur, fStart, fEnd) {
  const i0 = Math.floor(tStart * SR);
  const len = Math.floor(dur * SR);
  let bp1 = 0, bp2 = 0, ph = 0;
  for (let k = 0; k < len && i0 + k < N; k++) {
    const u = k / len;
    const env = Math.sin(u * Math.PI);
    const pan = 0.15 + 0.70 * u;
    const freq = fStart + (fEnd - fStart) * smoothstep(u, 0.0, 1.0);
    ph += (2 * Math.PI * freq) / SR;

    const w = white();
    const fCoeff = Math.min(0.45, (2 * Math.PI * (freq * 2.2)) / SR);
    bp1 += fCoeff * (w - bp1 - bp2 * 0.35);
    bp2 += fCoeff * bp1;

    const tone = Math.sin(ph) * 0.35 + Math.sin(ph * 1.5) * 0.18;
    const sig = (bp1 * 0.055 + tone * 0.022) * Math.pow(env, 1.3);
    left[i0 + k] += sig * (1 - pan);
    right[i0 + k] += sig * pan;
  }
}
addLaserWipeSweep(8.05, 1.30, 540, 290);
addLaserWipeSweep(11.75, 1.45, 280, 580);

{
  const iRise = Math.floor(14.42 * SR);
  const lenRise = Math.floor(0.54 * SR);
  let ph = 0;
  for (let k = 0; k < lenRise && iRise + k < N; k++) {
    const u = k / lenRise;
    const freq = 38 + 185 * Math.pow(u, 2.2);
    ph += (2 * Math.PI * freq) / SR;
    const env = Math.sin(u * Math.PI);
    const s = Math.sin(ph) * env * 0.16;
    left[iRise + k] += s;
    right[iRise + k] += s;
  }

  for (let sp = 0; sp < 48; sp++) {
    const t0 = 14.72 + Math.pow(rand(), 1.3) * 1.05;
    const idx0 = Math.floor(t0 * SR);
    const pan = 0.22 + rand() * 0.56;
    const freq = 2400 + rand() * 2800;
    const amp = 0.010 + rand() * 0.015;
    for (let k = 0; k < Math.floor(0.045 * SR) && idx0 + k < N; k++) {
      const dt = k / SR;
      const s =
        (Math.sin(2 * Math.PI * freq * dt) * 0.45 + white() * 0.55) *
        Math.exp(-dt * 95) *
        amp;
      left[idx0 + k] += s * (1 - pan);
      right[idx0 + k] += s * pan;
    }
  }
}

const pcm = Buffer.alloc(44 + N * 4);
pcm.write("RIFF", 0);
pcm.writeUInt32LE(36 + N * 4, 4);
pcm.write("WAVEfmt ", 8);
pcm.writeUInt32LE(16, 16);
pcm.writeUInt16LE(1, 20);
pcm.writeUInt16LE(2, 22);
pcm.writeUInt32LE(SR, 24);
pcm.writeUInt32LE(SR * 4, 28);
pcm.writeUInt16LE(4, 32);
pcm.writeUInt16LE(16, 34);
pcm.write("data", 36);
pcm.writeUInt32LE(N * 4, 40);

for (let i = 0; i < N; i++) {
  const l = Math.tanh(left[i] * 1.42) * 0.92;
  const r = Math.tanh(right[i] * 1.42) * 0.92;
  pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.floor(l * 32767))), 44 + i * 4);
  pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.floor(r * 32767))), 44 + i * 4 + 2);
}

fs.writeFileSync(OUT_WAV, pcm);
console.log(`wrote ${OUT_WAV}`);
