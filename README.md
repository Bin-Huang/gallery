# gallery

Real-time WebGL / Three.js visual experiments.

Live: https://www.bennhuang.com/gallery/

## Scenes

- [`rainy-alley`](./rainy-alley) — Night alley study in Three.js WebGL2 with planar wet-cobblestone reflections, GTAO, bullet-time spark freeze, and hidden-line wireframe wipe. ([live demo](https://www.bennhuang.com/gallery/rainy-alley/))

## Local development

```bash
cd rainy-alley
pnpm install
pnpm run setup   # fetches CC0 models, 4K PBR maps, and HDRI from Poly Haven
pnpm dev
```

## Credits & License

Code is MIT licensed. 3D scans, PBR textures, and environment HDRIs fetched by `scripts/fetch-assets.mjs` are CC0 from [Poly Haven](https://polyhaven.com/).
