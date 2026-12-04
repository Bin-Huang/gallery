import {
  Group,
  Scene,
  Mesh,
  Object3D,
  MeshStandardMaterial,
  MeshBasicMaterial,
  Color,
  Vector3,
  PointLight,
  SpotLight,
  RectAreaLight,
  TextureLoader,
  RepeatWrapping,
  SRGBColorSpace,
  LinearSRGBColorSpace,
  CylinderGeometry,
  PlaneGeometry,
  SphereGeometry,
  CatmullRomCurve3,
  TubeGeometry,
  DoubleSide,
  AdditiveBlending,
  ShaderMaterial,
  InstancedBufferGeometry,
  BufferAttribute,
  InstancedBufferAttribute,
  BoxGeometry,
  MathUtils,
  LoadingManager,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { makeGltfMaterialsWet, mulberry32, type AlleyLightAnchor } from "./weather";

RectAreaLightUniformsLib.init();

export const MODEL_NAMES = [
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
] as const;

export function createSoftBeamCone(opts: {
  rTop: number;
  rBot: number;
  height: number;
  color: number;
  opacity: number;
}) {
  const geo = new CylinderGeometry(opts.rTop, opts.rBot, opts.height, 32, 1, true);
  geo.translate(0, -opts.height * 0.5, 0);
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: {
      uColor: { value: new Color(opts.color) },
      uOpacity: { value: opts.opacity },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vViewN;
      varying vec3 vViewP;
      varying vec3 vWorldP;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldP = wp.xyz;
        vec4 vp = viewMatrix * wp;
        vViewP = -vp.xyz;
        vViewN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * vp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vViewN;
      varying vec3 vViewP;
      varying vec3 vWorldP;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
      }
      void main() {
        vec3 N = vViewN / max(length(vViewN), 1e-5);
        vec3 V = vViewP / max(length(vViewP), 1e-5);
        float edge = pow(max(abs(dot(N, V)), 1e-4), 2.3);
        float vy = clamp(vUv.y, 0.0, 1.0);
        float along = smoothstep(1.0, 0.88, vy) * pow(max(vy, 1e-4), 1.65);
        float groundFade = smoothstep(0.0, 0.45, vWorldP.y);
        float mist = 0.8 + 0.25 * noise(vWorldP.yz * 1.4 + vec2(uTime * 0.35, uTime * 0.9));
        float a = clamp(edge * along * groundFade * mist * uOpacity, 0.0, 1.0);
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
  });
  const mesh = new Mesh(geo, mat);
  mesh.renderOrder = 8;
  return { mesh, material: mat };
}

export async function loadAllAlleyAssets(onProgress?: (pct: number) => void) {
  const base = import.meta.env.BASE_URL;
  const manager = new LoadingManager();
  manager.onProgress = (_url, loaded, total) => {
    if (total > 0) onProgress?.(Math.min(99, Math.round((loaded / total) * 100)));
  };

  const gltfLoader = new GLTFLoader(manager);
  const texLoader = new TextureLoader(manager);
  const rgbeLoader = new RGBELoader(manager);

  const models: Record<string, Scene | Group> = {};
  await Promise.all(
    MODEL_NAMES.map(async (name) => {
      const gltf = await gltfLoader.loadAsync(`${base}ph/models/${name}/${name}.gltf`);
      if (name === "modular_urban_apartments_facade") {
        gltf.scene.traverse((o: any) => {
          if (o.isMesh && o.material && o.material.name?.includes("plaster")) {
            o.material.color.setRGB(0.46, 0.49, 0.54);
          }
        });
      }
      makeGltfMaterialsWet(gltf.scene, 0.24);
      models[name] = gltf.scene;
    }),
  );

  const loadTex = async (relPath: string, srgb: boolean) => {
    const t = await texLoader.loadAsync(`${base}${relPath}`);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.colorSpace = srgb ? SRGBColorSpace : LinearSRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };

  const [roadDiff, roadNor, roadRough, roadAO, roadDisp, hdriTex] = await Promise.all([
    loadTex("ph/textures/cobblestone_embedded_asphalt/Diffuse.jpg", true),
    loadTex("ph/textures/cobblestone_embedded_asphalt/nor_gl.jpg", false),
    loadTex("ph/textures/cobblestone_embedded_asphalt/Rough.jpg", false),
    loadTex("ph/textures/cobblestone_embedded_asphalt/AO.jpg", false),
    loadTex("ph/textures/cobblestone_embedded_asphalt/Displacement.jpg", false),
    rgbeLoader.loadAsync(`${base}ph/hdri/cobblestone_street_night_1k.hdr`),
  ]);

  onProgress?.(100);

  return {
    models,
    roadMaps: {
      diffuseMap: roadDiff,
      normalMap: roadNor,
      roughnessMap: roadRough,
      aoMap: roadAO,
      dispMap: roadDisp,
    },
    hdriTex,
  };
}

function extractKitModule(
  kitScene: Object3D,
  nodeNames: string[],
  anchorOffset = new Vector3(0, 0, 0),
  keepRelativeOffsets = false,
): Group {
  const g = new Group();
  for (const name of nodeNames) {
    const found = kitScene.getObjectByName(name);
    if (!found) continue;
    const c = found.clone(true);
    if (keepRelativeOffsets) {
      c.position.sub(anchorOffset);
    } else {
      c.position.set(0, 0, 0);
      c.rotation.set(0, 0, 0);
    }
    c.traverse((m: any) => {
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    g.add(c);
  }
  return g;
}

export function assembleRainyAlley(loaded: Awaited<ReturnType<typeof loadAllAlleyAssets>>) {
  const root = new Group();
  const { models } = loaded;
  const rng = mulberry32(20261204);

  const transparentExcludeAO: Object3D[] = [];
  const beamMaterials: ShaderMaterial[] = [];
  const staticAnchors: AlleyLightAnchor[] = [];

  const aptKit = models["modular_urban_apartments_facade"];
  const facKit = models["modular_factory_facade"];

  const darkBackMat = new MeshStandardMaterial({
    color: 0x090c11,
    roughness: 0.92,
    envMapIntensity: 0.08,
  });
  const leftBacking = new Mesh(new BoxGeometry(0.4, 10.5, 36.0), darkBackMat);
  leftBacking.position.set(-4.15, 5.2, -10.5);
  const rightBacking = new Mesh(new BoxGeometry(0.4, 10.5, 36.0), darkBackMat);
  rightBacking.position.set(4.15, 5.2, -10.5);
  root.add(leftBacking, rightBacking);

  const leftWallX = -3.60;
  const aptGroundBays: string[][] = [
    ["wall_window_centered_small_01", "window_centered_small_01"],
    ["wall_door_centered_large_01", "door_centered_large_01"],
    ["wall_door_offset_small_03", "door_offset_small_03"],
    ["wall_window_centered_double_01", "window_centered_double_01"],
    ["wall_door_centered_small_01", "door_centered_small_01"],
    ["wall_window_centered_large_01", "window_centered_large_01"],
    ["wall_door_offset_small_01", "door_offset_small_01"],
    ["wall_window_centered_small_02", "window_centered_small_02"],
    ["wall_door_centered_large_01", "door_centered_large_01"],
  ];

  const aptUpper1Bays: string[][] = [
    ["wall_window_centered_double_02", "window_centered_double_02"],
    ["wall_window_centered_large_02", "window_centered_large_02"],
    ["wall_window_centered_double_01", "window_centered_double_01"],
    ["wall_door_window_small_05", "door_window_small_05"],
    ["wall_window_centered_large_01", "window_centered_large_01"],
    ["wall_window_centered_double_02", "window_centered_double_02"],
    ["wall_window_centered_small_02", "window_centered_small_02"],
    ["wall_window_centered_large_02", "window_centered_large_02"],
    ["wall_window_centered_double_01", "window_centered_double_01"],
  ];

  const aptUpper2Bays: string[][] = [
    ["wall_window_centered_small_03", "window_centered_small_03"],
    ["wall_window_centered_double_03", "window_centered_double_03"],
    ["wall_window_centered_large_03", "window_centered_large_03"],
    ["wall_door_window_small_09", "door_window_small_09"],
    ["wall_window_centered_double_03", "window_centered_double_03"],
    ["wall_window_centered_large_03", "window_centered_large_03"],
    ["wall_window_centered_small_03", "window_centered_small_03"],
    ["wall_window_centered_double_03", "window_centered_double_03"],
    ["wall_window_centered_large_03", "window_centered_large_03"],
  ];

  for (let i = 0; i < 9; i++) {
    const bz = 1.5 - i * 3.0;
    const g0 = extractKitModule(aptKit, aptGroundBays[i]);
    g0.position.set(leftWallX, 0.0, bz);
    g0.rotation.y = Math.PI * 0.5;
    root.add(g0);

    const g1 = extractKitModule(aptKit, aptUpper1Bays[i]);
    g1.position.set(leftWallX, 3.0, bz);
    g1.rotation.y = Math.PI * 0.5;
    root.add(g1);

    const g2 = extractKitModule(aptKit, aptUpper2Bays[i]);
    g2.position.set(leftWallX, 6.0, bz);
    g2.rotation.y = Math.PI * 0.5;
    root.add(g2);

    for (const cy of [2.96, 5.96, 8.96]) {
      const corn = extractKitModule(aptKit, ["cornice_standard_standard_01"]);
      corn.position.set(leftWallX + 0.04, cy, bz);
      corn.rotation.y = Math.PI * 0.5;
      root.add(corn);
    }
  }

  const addRecessedWindowGlow = (
    x: number,
    y: number,
    z: number,
    faceSign: number,
    colorHex: number,
    intensity: number,
  ) => {
    const glowPlane = new Mesh(
      new PlaneGeometry(1.65, 1.85),
      new MeshBasicMaterial({ color: new Color(colorHex).multiplyScalar(intensity) }),
    );
    glowPlane.position.set(x - faceSign * 0.32, y, z);
    glowPlane.rotation.y = faceSign * Math.PI * 0.5;
    root.add(glowPlane);

    const rectLight = new RectAreaLight(colorHex, intensity * 1.15, 1.4, 1.6);
    rectLight.position.set(x + faceSign * 0.08, y, z);
    rectLight.lookAt(x + faceSign * 4.0, y - 0.8, z);
    root.add(rectLight);

    staticAnchors.push({
      position: new Vector3(x + faceSign * 0.4, y, z),
      color: new Color(colorHex),
      intensity: intensity * 0.42,
      radius: 6.5,
    });
  };

  addRecessedWindowGlow(leftWallX, 4.5, -4.5, +1, 0xff9438, 0.95);
  addRecessedWindowGlow(leftWallX, 7.5, -10.5, +1, 0xffa048, 0.85);
  addRecessedWindowGlow(leftWallX, 4.5, -13.5, +1, 0x569cd6, 0.65);

  const fireEscape = models["modular_fire_escape"].clone(true);
  fireEscape.position.set(leftWallX + 0.12, 6.0, -8.2);
  fireEscape.rotation.y = Math.PI * 0.5;
  root.add(fireEscape);

  const shutter = extractKitModule(models["rollershutter_door"], ["rollershutter_door_graffiti"]);
  shutter.position.set(leftWallX + 0.06, 0.0, -4.5);
  shutter.rotation.y = Math.PI * 0.5;
  shutter.scale.set(1.35, 1.05, 1.0);
  root.add(shutter);

  const fluorFixture = models["mounted_fluorescent_lights"].clone(true);
  fluorFixture.position.set(leftWallX + 0.28, 2.64, -4.5);
  fluorFixture.rotation.y = Math.PI * 0.5;
  fluorFixture.scale.setScalar(1.35);
  root.add(fluorFixture);

  const fluorTubeMat = new MeshBasicMaterial({ color: new Color(1.4, 2.9, 2.7) });
  const fluorTube = new Mesh(new BoxGeometry(0.05, 0.04, 1.22), fluorTubeMat);
  fluorTube.position.set(leftWallX + 0.30, 2.59, -4.5);
  root.add(fluorTube);

  const fluorAreaLight = new RectAreaLight(0x88fce8, 4.2, 1.25, 0.18);
  fluorAreaLight.position.set(leftWallX + 0.34, 2.58, -4.5);
  fluorAreaLight.lookAt(leftWallX + 3.0, 0.4, -4.5);
  root.add(fluorAreaLight);

  const fluorPoint = new PointLight(0x7ef7e2, 2.6, 6.2, 1.9);
  fluorPoint.position.set(leftWallX + 0.55, 2.48, -4.5);
  root.add(fluorPoint);

  const fluorAnchor: AlleyLightAnchor = {
    position: new Vector3(leftWallX + 0.6, 2.45, -4.5),
    color: new Color(0x7ef7e2),
    intensity: 1.05,
    radius: 6.5,
  };
  staticAnchors.push(fluorAnchor);

  const rightWallX = 3.60;
  const facGroundBays: string[][] = [
    ["wall_door_recessed_small_01", "door_recessed_small_01"],
    ["wall_door_garage_door_01", "door_garage_door_01"],
    ["wall_door_recessed_large_01", "door_recessed_large_01"],
    ["wall_door_recessed_small_02", "door_recessed_small_02"],
    ["wall_door_garage_centered_01", "door_garage_centered_01"],
    ["wall_door_recessed_large_01", "door_recessed_large_01"],
    ["wall_door_centered_large_01", "door_centered_large_01"],
    ["wall_door_recessed_small_01", "door_recessed_small_01"],
  ];
  const facGroundZs = [1.5, -2.5, -7.0, -10.0, -13.5, -17.5, -20.5, -23.5];

  facGroundZs.forEach((bz, idx) => {
    const fg = extractKitModule(facKit, facGroundBays[idx]);
    fg.position.set(rightWallX, 0.0, bz);
    fg.rotation.y = -Math.PI * 0.5;
    root.add(fg);
  });

  for (let i = 0; i < 9; i++) {
    const bz = 1.5 - i * 3.0;
    const u1 = extractKitModule(
      facKit,
      i % 2 === 0
        ? ["wall_window_centered_large_02", "window_centered_large_02"]
        : ["wall_window_centered_double_02", "window_centered_double_02"],
    );
    u1.position.set(rightWallX, 3.0, bz);
    u1.rotation.y = -Math.PI * 0.5;
    root.add(u1);

    const u2 = extractKitModule(
      facKit,
      i % 2 === 0
        ? ["wall_window_centered_medium_03", "window_centered_medium_03"]
        : ["wall_window_centered_double_03", "window_centered_double_03"],
    );
    u2.position.set(rightWallX, 6.0, bz);
    u2.rotation.y = -Math.PI * 0.5;
    root.add(u2);

    for (const cy of [2.96, 5.96, 8.96]) {
      const fcorn = extractKitModule(facKit, ["cornice02_standard_standard_01"]);
      fcorn.position.set(rightWallX - 0.04, cy, bz);
      fcorn.rotation.y = -Math.PI * 0.5;
      root.add(fcorn);
    }
  }

  addRecessedWindowGlow(rightWallX, 4.45, -7.5, -1, 0xff8e32, 0.85);
  addRecessedWindowGlow(rightWallX, 4.45, -16.5, -1, 0xff9840, 0.72);

  for (const fx of [-2.4, -0.5, 1.4, 3.1]) {
    const fence = extractKitModule(models["modular_chainlink_fence"], [
      "modular_chainlink_fence_double",
      "modular_chainlink_fence_door_frame",
    ]);
    fence.position.set(fx, 0.0, -23.8);
    root.add(fence);
  }

  for (let cx = -9.0; cx <= 9.0; cx += 3.0) {
    for (let floor = 0; floor < 3; floor++) {
      const cb = extractKitModule(
        facKit,
        floor === 0
          ? ["wall_door_recessed_large_01", "door_recessed_large_01"]
          : ["wall_window_centered_large_02", "window_centered_large_02"],
      );
      cb.position.set(cx, floor * 3.0, -29.8);
      root.add(cb);
    }
  }
  const crossBack = new Mesh(new BoxGeometry(24, 11, 0.5), darkBackMat);
  crossBack.position.set(0, 5.2, -30.3);
  root.add(crossBack);

  const lampPlacements = [
    { x: -2.72, z: -10.6, rotY: 0 },
    { x: 2.72, z: -18.8, rotY: Math.PI },
  ];
  for (const lp of lampPlacements) {
    const lamp = models["street_lamp_01"].clone(true);
    lamp.position.set(lp.x, 0.0, lp.z);
    lamp.rotation.y = lp.rotY;
    root.add(lamp);

    const bulbPos = new Vector3(lp.x, 3.26, lp.z);
    const bulbGlow = new Mesh(
      new SphereGeometry(0.065, 12, 12),
      new MeshBasicMaterial({ color: new Color(4.2, 2.3, 0.95) }),
    );
    bulbGlow.position.copy(bulbPos);
    root.add(bulbGlow);

    const spot = new SpotLight(0xff9c3c, 18.0, 12.5, 0.82, 0.72, 1.75);
    spot.position.copy(bulbPos);
    spot.target.position.set(lp.x * 0.25, 0.0, lp.z + 0.4);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0005;
    root.add(spot, spot.target);

    const cone = createSoftBeamCone({
      rTop: 0.14,
      rBot: 2.45,
      height: 3.25,
      color: 0xffa448,
      opacity: 0.16,
    });
    cone.mesh.position.copy(bulbPos);
    cone.mesh.rotation.z = lp.x < 0 ? 0.16 : -0.16;
    root.add(cone.mesh);
    transparentExcludeAO.push(cone.mesh);
    beamMaterials.push(cone.material);

    staticAnchors.push({
      position: bulbPos,
      color: new Color(0xff9c3c),
      intensity: 1.35,
      radius: 8.5,
    });
  }

  for (const sz of [-4.2, -14.2]) {
    const sec = models["security_light"].clone(true);
    sec.position.set(rightWallX - 0.02, 3.08, sz);
    sec.rotation.y = -Math.PI * 0.5;
    root.add(sec);

    const bPos = new Vector3(rightWallX - 0.24, 2.90, sz);
    const bOrb = new Mesh(
      new SphereGeometry(0.05, 10, 10),
      new MeshBasicMaterial({ color: new Color(3.8, 2.05, 0.82) }),
    );
    bOrb.position.copy(bPos);
    root.add(bOrb);

    const wSpot = new SpotLight(0xff9234, 13.5, 9.8, 0.85, 0.75, 1.75);
    wSpot.position.copy(bPos);
    wSpot.target.position.set(rightWallX - 2.1, 0.0, sz);
    if (sz === -4.2) {
      wSpot.castShadow = true;
      wSpot.shadow.mapSize.set(1024, 1024);
      wSpot.shadow.bias = -0.0005;
    }
    root.add(wSpot, wSpot.target);

    const wCone = createSoftBeamCone({
      rTop: 0.10,
      rBot: 2.0,
      height: 2.85,
      color: 0xff9a40,
      opacity: 0.14,
    });
    wCone.mesh.position.copy(bPos);
    wCone.mesh.rotation.z = -0.22;
    root.add(wCone.mesh);
    transparentExcludeAO.push(wCone.mesh);
    beamMaterials.push(wCone.material);

    staticAnchors.push({
      position: bPos,
      color: new Color(0xff9234),
      intensity: 1.15,
      radius: 7.2,
    });
  }

  const car = models["covered_car"].clone(true);
  car.position.set(1.78, 0.0, -6.85);
  car.rotation.y = 0.045;
  root.add(car);

  const trashCanRust = extractKitModule(
    models["metal_trash_can"],
    [
      "metal_trash_can_rust",
      "metal_trash_can_rust_handle_left",
      "metal_trash_can_rust_handle_right",
      "metal_trash_can_rust_lid",
    ],
    new Vector3(-0.5, 0, 0),
    true,
  );
  trashCanRust.position.set(-3.08, 0.0, -3.45);
  trashCanRust.rotation.y = 0.4;
  root.add(trashCanRust);

  const trashCanClean = extractKitModule(
    models["metal_trash_can"],
    ["metal_trash_can", "metal_trash_can_handle_left", "metal_trash_can_handle_right"],
    new Vector3(0.5, 0, 0),
    true,
  );
  trashCanClean.position.set(-3.02, 0.0, -5.55);
  trashCanClean.rotation.y = -0.25;
  root.add(trashCanClean);

  const bagPlacements = [
    [-2.78, 0.0, -3.88, 1.05, 0.3],
    [-2.96, 0.0, -4.32, 0.92, 1.8],
    [-2.62, 0.0, -5.18, 1.0, 2.4],
    [2.78, 0.0, -10.4, 1.08, 0.9],
    [2.95, 0.0, -10.85, 0.9, 2.1],
  ];
  for (const [bx, by, bz, sc, ry] of bagPlacements) {
    const bag = models["trashbag"].clone(true);
    bag.position.set(bx, by, bz);
    bag.scale.setScalar(sc);
    bag.rotation.y = ry;
    root.add(bag);
  }

  const hydrant = extractKitModule(
    models["fire_hydrant"],
    [
      "fire_hydrant_aged",
      "fire_hydrant_cap_01_aged",
      "fire_hydrant_cap_02_aged",
      "fire_hydrant_cap_03_aged",
      "fire_hydrant_chain_aged",
    ],
    new Vector3(0.3, 0, 0),
    true,
  );
  hydrant.position.set(-2.95, 0.0, -1.85);
  hydrant.rotation.y = 1.2;
  root.add(hydrant);

  const manhole = models["water_manhole_cover"].clone(true);
  manhole.position.set(-0.42, -0.022, -4.85);
  manhole.rotation.y = 0.5;
  root.add(manhole);

  const barrier = models["concrete_road_barrier"].clone(true);
  barrier.position.set(-1.65, 0.0, -19.8);
  barrier.rotation.y = 0.28;
  root.add(barrier);

  const stove = models["barrel_stove"].clone(true);
  stove.position.set(2.98, 0.0, -13.6);
  stove.rotation.y = -0.8;
  root.add(stove);

  const stoveLight = new PointLight(0xff5a1f, 3.8, 5.2, 1.8);
  stoveLight.position.set(2.85, 0.72, -13.6);
  root.add(stoveLight);
  staticAnchors.push({
    position: new Vector3(2.8, 0.7, -13.6),
    color: new Color(0xff5a1f),
    intensity: 0.95,
    radius: 5.0,
  });

  const acWallSpots = [
    { x: leftWallX + 0.22, y: 3.35, z: -2.4, ry: Math.PI * 0.5, rust: true },
    { x: leftWallX + 0.22, y: 3.35, z: -11.8, ry: Math.PI * 0.5, rust: false },
    { x: rightWallX - 0.22, y: 3.55, z: -5.8, ry: -Math.PI * 0.5, rust: true },
    { x: rightWallX - 0.22, y: 6.45, z: -9.2, ry: -Math.PI * 0.5, rust: false },
  ];
  for (const sp of acWallSpots) {
    const ac = extractKitModule(models["exterior_aircon_unit"], [
      sp.rust ? "exterior_aircon_unit_rusted" : "exterior_aircon_unit",
    ]);
    ac.position.set(sp.x, sp.y, sp.z);
    ac.rotation.y = sp.ry;
    root.add(ac);
  }

  const ubox1 = models["utility_box_01"].clone(true);
  ubox1.position.set(leftWallX + 0.04, 1.25, -6.3);
  ubox1.rotation.y = Math.PI * 0.5;
  const ubox2 = models["utility_box_02"].clone(true);
  ubox2.position.set(rightWallX - 0.04, 1.15, -9.8);
  ubox2.rotation.y = -Math.PI * 0.5;
  root.add(ubox1, ubox2);

  for (const gz of [-3.0, -12.0, -18.0]) {
    for (let seg = 0; seg < 8; seg++) {
      const pipe = extractKitModule(models["modular_metal_gutter"], ["modular_metal_gutter_section"]);
      pipe.position.set(leftWallX + 0.10, 0.15 + seg * 1.0, gz);
      pipe.rotation.y = Math.PI * 0.5;
      root.add(pipe);
    }
  }

  for (let seg = 0; seg < 6; seg++) {
    const duct = extractKitModule(models["modular_airduct_circular_01"], ["modular_airduct_circular_triple"]);
    duct.position.set(rightWallX - 0.24, 2.6 + seg * 1.38, -8.8);
    duct.rotation.x = Math.PI * 0.5;
    root.add(duct);
  }

  const buildUtilityPole = (px: number, pz: number, rotY: number) => {
    const pGroup = new Group();
    pGroup.position.set(px, 0.0, pz);
    pGroup.rotation.y = rotY;
    const shaft = extractKitModule(models["modular_electricity_poles"], ["pole_large"]);
    const arm = extractKitModule(models["modular_electricity_poles"], ["connection_large_01"]);
    arm.position.set(0, 6.15, 0);
    const ins = extractKitModule(models["modular_electricity_poles"], ["insulators_large"]);
    ins.position.set(0, 6.32, 0);
    const fuse = extractKitModule(models["modular_electricity_poles"], ["fuse_02"]);
    fuse.position.set(0, 5.45, 0.12);
    pGroup.add(shaft, arm, ins, fuse);
    root.add(pGroup);
  };
  buildUtilityPole(-2.68, -11.8, Math.PI * 0.5);
  buildUtilityPole(2.68, -21.2, -Math.PI * 0.5);

  const wireMat = new MeshStandardMaterial({ color: 0x111419, roughness: 0.32, metalness: 0.75 });
  const cableSets = [
    [
      new Vector3(-2.68, 6.42, 2.0),
      new Vector3(-2.68, 6.12, -5.0),
      new Vector3(-2.68, 6.45, -11.8),
      new Vector3(-2.68, 6.08, -18.0),
      new Vector3(-2.68, 6.4, -24.5),
    ],
    [new Vector3(-2.45, 6.35, -11.8), new Vector3(0.0, 5.82, -16.5), new Vector3(2.55, 6.42, -21.2)],
    [new Vector3(-3.5, 5.65, -4.5), new Vector3(0.0, 5.18, -7.2), new Vector3(3.5, 5.75, -9.8)],
  ];
  for (const pts of cableSets) {
    const curve = new CatmullRomCurve3(pts);
    root.add(new Mesh(new TubeGeometry(curve, 36, 0.013, 6, false), wireMat));
  }

  const carHeadSpot = new SpotLight(0xfff0d4, 0.0, 36.0, 0.48, 0.55, 1.2);
  carHeadSpot.castShadow = true;
  carHeadSpot.shadow.mapSize.set(1024, 1024);
  carHeadSpot.shadow.bias = -0.0004;
  root.add(carHeadSpot, carHeadSpot.target);

  const carTailPoint = new PointLight(0xff1e32, 0.0, 15.0, 1.45);
  root.add(carTailPoint);

  const carBeamCone = createSoftBeamCone({
    rTop: 0.28,
    rBot: 4.2,
    height: 21.0,
    color: 0xffe8c2,
    opacity: 0.0,
  });
  carBeamCone.mesh.rotation.x = -Math.PI * 0.5 - 0.03;
  root.add(carBeamCone.mesh);
  transparentExcludeAO.push(carBeamCone.mesh);
  beamMaterials.push(carBeamCone.material);

  const arcBox = models["utility_box_01"].clone(true);
  arcBox.position.set(leftWallX + 0.04, 2.65, -8.7);
  arcBox.rotation.y = Math.PI * 0.5;
  root.add(arcBox);

  const arcOrigin = new Vector3(-3.36, 2.88, -8.7);
  const arcLight = new PointLight(0xffa448, 0.0, 18.0, 1.45);
  arcLight.position.set(-2.95, 2.88, -8.7);
  root.add(arcLight);

  const arcFlareMat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uOpacity: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 center = vec3(-3.34, 2.88, -8.7);
        vec3 toCam = normalize(cameraPosition - center);
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
        vec3 up = cross(toCam, right);
        vec3 world = center + (right * position.x + up * position.y) * 0.85;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float core = pow(max(0.0, 1.0 - d), 3.6);
        vec3 col = mix(vec3(4.5, 1.8, 0.4), vec3(2.2, 4.8, 7.5), core);
        gl_FragColor = vec4(col * core * uOpacity, core * uOpacity);
      }
    `,
  });
  const arcCore = new Mesh(new PlaneGeometry(1, 1), arcFlareMat);
  arcCore.frustumCulled = false;
  root.add(arcCore);
  transparentExcludeAO.push(arcCore);

  const SPARK_COUNT = 165;
  const sparkSeeds = Array.from({ length: SPARK_COUNT }, () => {
    const ang = (rng() - 0.5) * Math.PI * 0.92;
    const spd = 2.2 + rng() * 6.8;
    return {
      vx: Math.cos(ang) * spd * (0.65 + rng() * 0.55) + 0.8,
      vy: -3.2 + rng() * 6.0,
      vz: Math.sin(ang) * spd * 0.95,
      life: 0.85 + rng() * 1.15,
      warm: rng(),
      isCyan: rng() < 0.18,
    };
  });

  const sparkGeo = new InstancedBufferGeometry();
  sparkGeo.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3),
  );
  sparkGeo.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  sparkGeo.setIndex([0, 1, 2, 0, 2, 3]);

  const sPos = new Float32Array(SPARK_COUNT * 3);
  const sVel = new Float32Array(SPARK_COUNT * 3);
  const sCol = new Float32Array(SPARK_COUNT * 3);
  const sAlp = new Float32Array(SPARK_COUNT);
  sparkGeo.setAttribute("aPos", new InstancedBufferAttribute(sPos, 3));
  sparkGeo.setAttribute("aVel", new InstancedBufferAttribute(sVel, 3));
  sparkGeo.setAttribute("aColor", new InstancedBufferAttribute(sCol, 3));
  sparkGeo.setAttribute("aAlpha", new InstancedBufferAttribute(sAlp, 1));
  sparkGeo.instanceCount = SPARK_COUNT;

  const sparkMat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aPos;
      attribute vec3 aVel;
      attribute vec3 aColor;
      attribute float aAlpha;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vUv = uv; vColor = aColor; vAlpha = aAlpha;
        if (aAlpha <= 0.001) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        float spd = max(length(aVel), 0.05);
        vec3 dir = aVel / spd;
        vec3 camVec = cameraPosition - aPos;
        vec3 toCam = camVec / max(length(camVec), 1e-4);
        vec3 cr = cross(dir, toCam);
        vec3 side = length(cr) > 1e-4 ? normalize(cr) : vec3(1.0, 0.0, 0.0);
        float len = clamp(spd * 0.036, 0.055, 0.24);
        vec3 world = aPos + side * (position.x * 0.018) + dir * (position.y * len);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float across = smoothstep(0.0, 0.5, vUv.x) * smoothstep(1.0, 0.5, vUv.x);
        float tail = smoothstep(0.0, 0.82, vUv.y) * smoothstep(1.0, 0.78, vUv.y);
        float head = exp(-pow((vUv.y - 0.80) * 6.5, 2.0));
        vec3 col = vColor * (0.75 + head * 1.45) + vec3(1.8, 1.3, 0.6) * head * 0.55;
        float a = across * (tail * 0.85 + head * 0.65) * vAlpha;
        gl_FragColor = vec4(col * a, clamp(a, 0.0, 1.0));
      }
    `,
  });
  const sparkMesh = new Mesh(sparkGeo, sparkMat);
  sparkMesh.frustumCulled = false;
  sparkMesh.renderOrder = 12;
  root.add(sparkMesh);
  transparentExcludeAO.push(sparkMesh);

  const dynamicAnchors: AlleyLightAnchor[] = [
    { position: new Vector3(0, 1.1, -18), color: new Color(0xffe8bf), intensity: 0, radius: 15.0 },
    { position: new Vector3(0, 0.9, -22), color: new Color(0xff1e32), intensity: 0, radius: 10.0 },
    { position: arcOrigin.clone(), color: new Color(0x88e6ff), intensity: 0, radius: 14.0 },
  ];

  return {
    root,
    transparentExcludeAO,
    update(simTime: number): { anchors: AlleyLightAnchor[]; lightning: number } {
      const buzz = Math.sin(simTime * 57.0) > 0.94 && Math.sin(simTime * 9.1) > 0.45 ? 0.42 : 1.0;
      fluorAreaLight.intensity = 4.2 * buzz;
      fluorPoint.intensity = 2.6 * buzz;
      fluorTubeMat.color.setRGB(1.4 * buzz, 2.9 * buzz, 2.7 * buzz);
      fluorAnchor.intensity = 1.05 * buzz;

      stoveLight.intensity = 3.2 + Math.sin(simTime * 13.0) * 0.55 + Math.cos(simTime * 23.0) * 0.35;

      let carActive = false;
      let carU = 0;
      if (simTime >= 2.8 && simTime <= 6.3) {
        carActive = true;
        carU = (simTime - 2.8) / 3.5;
      } else if (simTime >= 8.15 && simTime <= 11.85) {
        carActive = true;
        carU = 1.0 - (simTime - 8.15) / 3.7;
      }

      if (carActive) {
        const env = Math.sin(carU * Math.PI);
        const carX = MathUtils.lerp(-5.8, 5.8, carU);
        carHeadSpot.position.set(carX, 1.05, -24.4);
        carHeadSpot.target.position.set(carX * 0.2, 0.45, -4.0);
        carHeadSpot.intensity = env * 135.0;

        carBeamCone.mesh.position.set(carX, 1.05, -24.2);
        carBeamCone.mesh.rotation.y = -carX * 0.05;
        carBeamCone.material.uniforms.uOpacity.value = env * 0.38;

        const tailEnv =
          MathUtils.smoothstep(carU, 0.35, 0.75) * (1.0 - MathUtils.smoothstep(carU, 0.88, 1.0));
        carTailPoint.position.set(carX - 1.8, 0.95, -23.9);
        carTailPoint.intensity = tailEnv * 30.0;

        dynamicAnchors[0].position.set(carX * 0.4, 1.0, -16.5);
        dynamicAnchors[0].intensity = env * 2.4;
        dynamicAnchors[1].position.set(carX - 1.5, 0.9, -22.5);
        dynamicAnchors[1].intensity = tailEnv * 1.75;
      } else {
        carHeadSpot.intensity = 0;
        carBeamCone.material.uniforms.uOpacity.value = 0;
        carTailPoint.intensity = 0;
        dynamicAnchors[0].intensity = 0;
        dynamicAnchors[1].intensity = 0;
      }

      let lightning = 0.0;
      if (simTime > 6.32 && simTime < 6.82) {
        const lt = simTime - 6.32;
        const p1 = Math.exp(-Math.pow((lt - 0.08) * 22.0, 2.0));
        const p2 = Math.exp(-Math.pow((lt - 0.25) * 14.0, 2.0)) * 0.75;
        lightning = Math.min(1.0, p1 + p2);
      }

      const arcAge = simTime - 6.82;
      let arcFlash = 0.0;
      if (arcAge >= 0 && arcAge < 0.72) {
        const stutter = 0.65 + 0.35 * Math.sin(arcAge * 125.0);
        arcFlash = Math.pow(1.0 - arcAge / 0.72, 1.15) * stutter;
      }
      arcLight.intensity = arcFlash * 42.0;
      arcFlareMat.uniforms.uOpacity.value = arcFlash * 0.88;
      dynamicAnchors[2].intensity = arcFlash * 3.4;

      const posA = sparkGeo.getAttribute("aPos") as InstancedBufferAttribute;
      const velA = sparkGeo.getAttribute("aVel") as InstancedBufferAttribute;
      const colA = sparkGeo.getAttribute("aColor") as InstancedBufferAttribute;
      const alpA = sparkGeo.getAttribute("aAlpha") as InstancedBufferAttribute;

      for (let i = 0; i < SPARK_COUNT; i++) {
        const s = sparkSeeds[i];
        if (arcAge > 0 && arcAge < s.life) {
          const u = arcAge / s.life;
          const px = arcOrigin.x + s.vx * arcAge;
          let py = arcOrigin.y + s.vy * arcAge - 0.5 * 9.8 * arcAge * arcAge;
          let vyNow = s.vy - 9.8 * arcAge;
          const pz = arcOrigin.z + s.vz * arcAge;

          if (py < 0.03) {
            py = 0.03 + (0.03 - py) * 0.42;
            vyNow = Math.abs(vyNow) * 0.42;
          }

          posA.setXYZ(i, px, py, pz);
          velA.setXYZ(i, s.vx, vyNow, s.vz);
          if (s.isCyan) {
            colA.setXYZ(i, 0.35, 2.5 + s.warm * 0.9, 6.8);
          } else {
            colA.setXYZ(i, 5.8, 1.15 + s.warm * 1.15, 0.14 + s.warm * 0.18);
          }
          alpA.setX(i, Math.pow(1.0 - u, 1.1));
        } else {
          posA.setXYZ(i, 0, -50, 0);
          velA.setXYZ(i, 0, 1, 0);
          alpA.setX(i, 0);
        }
      }
      posA.needsUpdate = true;
      velA.needsUpdate = true;
      colA.needsUpdate = true;
      alpA.needsUpdate = true;

      for (const bm of beamMaterials) {
        bm.uniforms.uTime.value = simTime;
      }

      return {
        anchors: [...staticAnchors, ...dynamicAnchors],
        lightning,
      };
    },
  };
}
