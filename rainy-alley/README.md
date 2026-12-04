# rainy-alley

20-second looping night alley scene built with Three.js (r175, WebGL2).

- Height-driven puddles over 4K `cobblestone_embedded_asphalt` displacement, normal, roughness, and AO maps
- Planar reflection pass with roughness-weighted anisotropic blur
- Denoised screen-space GTAO (`GTAOPass`), golden-angle depth-of-field, bloom, and ACES filmic grading
- Analytical bullet-time deceleration at `07.1s` with a depth-occluded 3D wireframe wipe

## Usage

```bash
pnpm install
pnpm run setup   # downloads CC0 Poly Haven assets into public/ph/
pnpm dev
```

Use the bottom bar to scrub the 20s timeline or toggle `FREE CAM` to orbit manually.

## Offline 60fps capture

Optional scripts in `scripts/` synthesize a matching stereo WAV track and record a 1080p60 MP4 via headless Chromium (`playwright` + `ffmpeg` required):

```bash
pnpm add -D playwright
node scripts/generate-audio.mjs
node scripts/render-video.mjs
```
