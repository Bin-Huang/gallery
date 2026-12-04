import {
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  WebGLRenderer,
  WebGLRenderTarget,
  HalfFloatType,
  LinearFilter,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  Color,
  Texture,
  InstancedBufferGeometry,
  BufferAttribute,
  InstancedBufferAttribute,
  NormalBlending,
  Plane,
  Material,
  MeshStandardMaterial,
  DoubleSide,
} from "three";

const MAX_LIGHTS = 14;

export interface AlleyLightAnchor {
  position: Vector3;
  color: Color;
  intensity: number;
  radius: number;
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeGltfMaterialsWet(
  root: Scene | Mesh | { traverse: (cb: (o: unknown) => void) => void },
  envIntensity = 1.15,
) {
  const seen = new Set<string>();
  root.traverse((obj: any) => {
    if (!obj || !obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    const mats: Material[] = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!(m instanceof MeshStandardMaterial)) continue;
      m.envMapIntensity = envIntensity;
      if (seen.has(m.uuid)) continue;
      seen.add(m.uuid);

      m.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            "#include <common>\nvarying vec3 vPhWorldN;\nvarying vec3 vPhWorldP;",
          )
          .replace(
            "#include <beginnormal_vertex>",
            `#include <beginnormal_vertex>
            #ifdef USE_INSTANCING
              vPhWorldN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
            #else
              vPhWorldN = normalize(mat3(modelMatrix) * objectNormal);
            #endif`,
          )
          .replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
            #ifdef USE_INSTANCING
              vPhWorldP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
            #else
              vPhWorldP = (modelMatrix * vec4(transformed, 1.0)).xyz;
            #endif`,
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
            varying vec3 vPhWorldN;
            varying vec3 vPhWorldP;
            float phHash(vec2 p) {
              p = fract(p * vec2(127.1, 311.7));
              p += dot(p, p + 34.23);
              return fract(p.x * p.y);
            }
            float phNoise(vec2 p) {
              vec2 i = floor(p);
              vec2 f = fract(p);
              f = f * f * (3.0 - 2.0 * f);
              return mix(
                mix(phHash(i), phHash(i + vec2(1.0, 0.0)), f.x),
                mix(phHash(i + vec2(0.0, 1.0)), phHash(i + vec2(1.0, 1.0)), f.x),
                f.y
              );
            }`,
          )
          .replace(
            "#include <map_fragment>",
            `#include <map_fragment>
            float splashZone = smoothstep(1.65, 0.05, vPhWorldP.y);
            float streakNoise = phNoise(vec2(vPhWorldP.x * 3.5 + vPhWorldP.z * 3.5, vPhWorldP.y * 0.7));
            float upWet = smoothstep(-0.25, 0.75, vPhWorldN.y);
            float phWet = clamp(upWet * 0.85 + splashZone * 0.65 + streakNoise * 0.25 - 0.08, 0.0, 1.0);
            diffuseColor.rgb *= mix(0.76, 0.36, phWet);`,
          )
          .replace(
            "#include <roughnessmap_fragment>",
            `#include <roughnessmap_fragment>
            roughnessFactor = clamp(mix(roughnessFactor * 0.88, roughnessFactor * 0.28 + 0.03, phWet), 0.04, 1.0);`,
          );
      };
      m.customProgramCacheKey = () => "ph-wet-pbr-v1";
      m.needsUpdate = true;
    }
  });
}

export function createWetCobbleRoad(opts: {
  width: number;
  height: number;
  diffuseMap: Texture;
  normalMap: Texture;
  roughnessMap: Texture;
  aoMap: Texture;
  dispMap: Texture;
}) {
  const reflectionRT = new WebGLRenderTarget(
    Math.max(640, Math.floor(opts.width * 0.7)),
    Math.max(360, Math.floor(opts.height * 0.7)),
    {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: true,
    },
  );

  const mirrorCam = new PerspectiveCamera();
  const clipPlane = new Plane(new Vector3(0, 1, 0), 0.015);

  const lightPositions = Array.from({ length: MAX_LIGHTS }, () => new Vector3());
  const lightColors = Array.from({ length: MAX_LIGHTS }, () => new Color());
  const lightParams = new Float32Array(MAX_LIGHTS * 2);

  const uniforms = {
    uTime: { value: 0 },
    uDiffuse: { value: opts.diffuseMap },
    uNormal: { value: opts.normalMap },
    uRough: { value: opts.roughnessMap },
    uAO: { value: opts.aoMap },
    uDisp: { value: opts.dispMap },
    uReflection: { value: reflectionRT.texture },
    uResolution: { value: new Vector2(opts.width, opts.height) },
    uCameraPos: { value: new Vector3() },
    uLightPos: { value: lightPositions },
    uLightCol: { value: lightColors },
    uLightParams: { value: lightParams },
    uLightCount: { value: 0 },
    uFogColor: { value: new Color(0x04070d) },
    uFogDensity: { value: 0.056 },
    uLightning: { value: 0.0 },
  };

  const material = new ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldP;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldP = wp.xyz;
        vUv = wp.xz * 0.3125;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uDiffuse;
      uniform sampler2D uNormal;
      uniform sampler2D uRough;
      uniform sampler2D uAO;
      uniform sampler2D uDisp;
      uniform sampler2D uReflection;
      uniform vec2 uResolution;
      uniform vec3 uCameraPos;
      uniform vec3 uLightPos[${MAX_LIGHTS}];
      uniform vec3 uLightCol[${MAX_LIGHTS}];
      uniform float uLightParams[${MAX_LIGHTS * 2}];
      uniform int uLightCount;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uLightning;

      varying vec2 vUv;
      varying vec3 vWorldP;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 345.45));
        p += dot(p, p + 34.345);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p *= 2.07;
          a *= 0.5;
        }
        return v;
      }

      float microRipple(vec2 uv) {
        vec2 g = floor(uv);
        vec2 f = fract(uv);
        float h = 0.0;
        for (int y = -1; y <= 1; y++) {
          for (int x = -1; x <= 1; x++) {
            vec2 o = vec2(float(x), float(y));
            vec2 id = g + o;
            float r = hash21(id);
            float life = uTime * 1.55 + r;
            float cycle = floor(life);
            float t = fract(life);
            float spawn = step(0.76, hash21(id + cycle * 1.73));
            vec2 c = o + vec2(hash21(id + cycle * 2.31), hash21(id + cycle * 3.71));
            float d = length(f - c);
            float rad = t * 0.65;
            float ring = exp(-pow((d - rad) * 14.0, 2.0)) * sin((d - rad) * 58.0);
            h += ring * sin(t * 3.14159) * (1.0 - t * 0.6) * spawn;
          }
        }
        return h;
      }

      void main() {
        vec3 scanAlbedo = pow(texture2D(uDiffuse, vUv).rgb, vec3(2.2));
        vec3 scanNMap = texture2D(uNormal, vUv).xyz * 2.0 - 1.0;
        float scanRough = texture2D(uRough, vUv).r;
        float scanAO = texture2D(uAO, vUv).r;
        float scanHeight = texture2D(uDisp, vUv).r;

        float rutL = exp(-pow((vWorldP.x + 1.05) * 1.65, 2.0)) * 0.19;
        float rutR = exp(-pow((vWorldP.x - 0.95) * 1.55, 2.0)) * 0.18;
        float macroNoise = fbm(vWorldP.xz * 0.36 + vec2(2.7, 8.1));

        float waterLevel = -0.165 + rutL + rutR + (macroNoise - 0.48) * 0.56;
        float waterDepth = waterLevel - (scanHeight - 0.45) * 0.52;

        float puddleMask = smoothstep(-0.015, 0.06, waterDepth);
        float deepWater = smoothstep(0.01, 0.15, waterDepth);
        float shorelineWet = smoothstep(-0.14, 0.01, waterDepth);

        vec3 rockNormal = normalize(vec3(scanNMap.x * 1.35, 1.0, scanNMap.y * 1.35));

        float e = 0.03;
        vec2 ruv = vWorldP.xz * 3.2;
        float r0 = microRipple(ruv);
        float rx = microRipple(ruv + vec2(e, 0.0));
        float rz = microRipple(ruv + vec2(0.0, e));
        vec3 waterNormal = normalize(vec3(-(rx - r0) * 0.11, 1.0, -(rz - r0) * 0.11));

        vec3 N = normalize(mix(rockNormal, waterNormal, puddleMask * 0.96));

        vec3 dampAlbedo = scanAlbedo * scanAO * mix(0.34, 0.16, shorelineWet);
        vec3 submergedAlbedo = dampAlbedo * mix(1.0, 0.28, deepWater);
        float roughness = mix(clamp(scanRough * 0.52, 0.11, 0.42), 0.015, puddleMask);

        vec3 V = normalize(uCameraPos - vWorldP);
        float NoV = max(dot(N, V), 0.015);
        float F0 = mix(0.038, 0.022, puddleMask);
        float fresnel = F0 + (1.0 - F0) * pow(1.0 - NoV, 4.6);

        // uResolution must match the supersampled sceneRT dimensions, not CSS viewport size
        vec2 screenUV = gl_FragCoord.xy / uResolution;
        vec2 baseReflUV = vec2(screenUV.x, 1.0 - screenUV.y);
        vec2 normOffset = vec2(N.x, N.z) * mix(0.042, 0.009, puddleMask);

        vec3 reflCol = vec3(0.0);
        float blurX = roughness * 0.022;
        float blurY = roughness * 0.085;
        for (int i = 0; i < 14; i++) {
          float fi = float(i);
          float rad = sqrt((fi + 0.5) / 14.0);
          float ang = fi * 2.39996323;
          vec2 tap = vec2(cos(ang) * blurX, sin(ang) * blurY) * rad;
          vec2 suv = clamp(baseReflUV + normOffset + tap, vec2(0.002), vec2(0.998));
          reflCol += texture2D(uReflection, suv).rgb;
        }
        reflCol /= 14.0;

        vec3 skyAmb = (vec3(0.035, 0.055, 0.095) + vec3(0.18, 0.24, 0.35) * uLightning) * scanAO;
        vec3 diffuseAcc = skyAmb;
        vec3 specAcc = vec3(0.0);

        for (int i = 0; i < ${MAX_LIGHTS}; i++) {
          if (i >= uLightCount) break;
          vec3 lPos = uLightPos[i];
          vec3 lCol = uLightCol[i];
          float lInt = uLightParams[i * 2];
          float lRad = uLightParams[i * 2 + 1];
          if (lInt <= 0.001) continue;

          vec3 Lvec = lPos - vWorldP;
          float dist = length(Lvec);
          vec3 L = Lvec / max(dist, 0.001);
          float atten = pow(clamp(1.0 - dist / max(lRad, 0.1), 0.0, 1.0), 2.15) * lInt;

          float NoL = max(dot(N, L), 0.0);
          diffuseAcc += lCol * NoL * atten * 0.42 * scanAO;

          vec3 H = normalize(L + V);
          float NoH = max(dot(N, H), 0.0);
          float specPow = mix(36.0 / max(roughness * roughness, 0.02), 620.0, puddleMask);
          float spec = pow(NoH, clamp(specPow, 18.0, 650.0)) * mix(0.55, 1.9, puddleMask);
          specAcc += lCol * spec * atten;
        }

        float reflMix = clamp(mix(fresnel * 0.65, mix(0.68, 0.94, fresnel), puddleMask), 0.02, 0.94);
        vec3 col = submergedAlbedo * diffuseAcc * (1.0 - reflMix * 0.65)
                 + reflCol * reflMix * mix(0.48, 1.0, puddleMask)
                 + specAcc;

        float camDist = length(uCameraPos - vWorldP);
        float fogF = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
        vec3 fogCol = uFogColor + vec3(0.06, 0.09, 0.15) * uLightning;
        col = mix(col, fogCol, clamp(fogF, 0.0, 1.0));

        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(28.0)), 1.0);
      }
    `,
  });

  const roadMesh = new Mesh(new PlaneGeometry(36, 65, 72, 130), material);
  roadMesh.rotation.x = -Math.PI * 0.5;
  roadMesh.position.set(0, 0, -12);

  return {
    roadMesh,
    reflectionRT,
    uniforms,
    setSize(w: number, h: number) {
      uniforms.uResolution.value.set(w, h);
      reflectionRT.setSize(Math.max(640, Math.floor(w * 0.7)), Math.max(360, Math.floor(h * 0.7)));
    },
    renderReflection(
      renderer: WebGLRenderer,
      scene: Scene,
      camera: PerspectiveCamera,
      hideList: Mesh[],
    ) {
      camera.updateMatrixWorld();
      const cp = camera.position;
      const forward = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const target = cp.clone().addScaledVector(forward, 10.0);

      mirrorCam.fov = camera.fov;
      mirrorCam.aspect = camera.aspect;
      mirrorCam.near = camera.near;
      mirrorCam.far = camera.far;
      mirrorCam.up.set(0, 1, 0);
      mirrorCam.position.set(cp.x, -cp.y, cp.z);
      mirrorCam.lookAt(target.x, -target.y, target.z);
      mirrorCam.updateProjectionMatrix();
      mirrorCam.updateMatrixWorld();

      roadMesh.visible = false;
      for (const m of hideList) m.visible = false;

      const prevTarget = renderer.getRenderTarget();
      const prevClip = renderer.localClippingEnabled;
      const prevPlanes = renderer.clippingPlanes;
      renderer.localClippingEnabled = true;
      renderer.clippingPlanes = [clipPlane];

      renderer.setRenderTarget(reflectionRT);
      renderer.clear();
      renderer.render(scene, mirrorCam);

      renderer.clippingPlanes = prevPlanes;
      renderer.localClippingEnabled = prevClip;
      renderer.setRenderTarget(prevTarget);

      roadMesh.visible = true;
      for (const m of hideList) m.visible = true;
    },
    update(t: number, camera: PerspectiveCamera, anchors: AlleyLightAnchor[], lightning = 0) {
      uniforms.uTime.value = t;
      uniforms.uCameraPos.value.copy(camera.position);
      uniforms.uLightning.value = lightning;
      const n = Math.min(anchors.length, MAX_LIGHTS);
      uniforms.uLightCount.value = n;
      for (let i = 0; i < n; i++) {
        lightPositions[i].copy(anchors[i].position);
        lightColors[i].copy(anchors[i].color);
        lightParams[i * 2] = anchors[i].intensity;
        lightParams[i * 2 + 1] = anchors[i].radius;
      }
    },
  };
}

export function createAlleyRainAndMist(count = 22000) {
  const rng = mulberry32(918273);
  const geometry = new InstancedBufferGeometry();

  const positions = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  const aSeed = new Float32Array(count * 3);
  const aRand = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    aSeed[i * 3 + 0] = rng();
    aSeed[i * 3 + 1] = rng();
    aSeed[i * 3 + 2] = rng();
    aRand[i] = rng();
  }
  geometry.setAttribute("aSeed", new InstancedBufferAttribute(aSeed, 3));
  geometry.setAttribute("aRand", new InstancedBufferAttribute(aRand, 1));
  geometry.instanceCount = count;

  const lightPositions = Array.from({ length: MAX_LIGHTS }, () => new Vector3());
  const lightColors = Array.from({ length: MAX_LIGHTS }, () => new Color());
  const lightParams = new Float32Array(MAX_LIGHTS * 2);

  const uniforms = {
    uTime: { value: 0 },
    uWind: { value: new Vector3(1.15, 0, 0.65) },
    uCameraPos: { value: new Vector3() },
    uVolume: { value: new Vector3(13.0, 14.0, 34.0) },
    uSpeed: { value: 22.5 },
    uLength: { value: 0.48 },
    uWidth: { value: 0.0038 },
    uOpacity: { value: 0.16 },
    uLightPos: { value: lightPositions },
    uLightCol: { value: lightColors },
    uLightParams: { value: lightParams },
    uLightCount: { value: 0 },
    uLightning: { value: 0.0 },
  };

  const material = new ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uWind;
      uniform vec3 uCameraPos;
      uniform vec3 uVolume;
      uniform float uSpeed;
      uniform float uLength;
      uniform float uWidth;
      uniform vec3 uLightPos[${MAX_LIGHTS}];
      uniform vec3 uLightCol[${MAX_LIGHTS}];
      uniform float uLightParams[${MAX_LIGHTS * 2}];
      uniform int uLightCount;
      uniform float uLightning;

      attribute vec3 aSeed;
      attribute float aRand;

      varying vec2 vUv;
      varying float vRand;
      varying vec3 vLit;
      varying float vNearFade;

      void main() {
        vUv = uv;
        vRand = aRand;

        vec3 vol = uVolume;
        vec3 origin = vec3(-vol.x * 0.5, -0.2, -28.0);
        float speed = uSpeed * (0.78 + 0.45 * aRand);
        vec3 disp = vec3(uWind.x, -speed, uWind.z) * uTime;
        vec3 pos = mod(aSeed * vol + disp - origin, vol) + origin;

        float camDist = length(uCameraPos - pos);
        vNearFade = smoothstep(1.05, 3.4, camDist) * smoothstep(32.0, 12.0, camDist);

        vec3 vel = normalize(vec3(uWind.x, -speed, uWind.z));
        vec3 toCam = normalize(uCameraPos - pos);
        vec3 side = normalize(cross(vel, toCam));

        float len = uLength * (0.6 + 0.8 * aRand);
        vec3 world = pos + side * (position.x * uWidth) + vel * (position.y * len);

        vec3 lit = vec3(0.08, 0.11, 0.16) + vec3(0.35, 0.42, 0.55) * uLightning;
        for (int i = 0; i < ${MAX_LIGHTS}; i++) {
          if (i >= uLightCount) break;
          float d = length(uLightPos[i] - pos);
          float rad = max(uLightParams[i * 2 + 1], 0.1);
          float att = pow(clamp(1.0 - d / rad, 0.0, 1.0), 2.3) * uLightParams[i * 2];
          lit += uLightCol[i] * att * 1.15;
        }
        vLit = lit;

        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec2 vUv;
      varying float vRand;
      varying vec3 vLit;
      varying float vNearFade;

      void main() {
        float across = smoothstep(0.0, 0.5, vUv.x) * smoothstep(1.0, 0.5, vUv.x);
        float along = smoothstep(0.0, 0.2, vUv.y) * smoothstep(1.0, 0.4, vUv.y);
        float lum = dot(vLit, vec3(0.333));
        float alpha = across * along * uOpacity * (0.4 + 0.6 * vRand) * clamp(lum * 1.8, 0.18, 2.5) * vNearFade;
        gl_FragColor = vec4(vLit, clamp(alpha, 0.0, 0.72));
      }
    `,
  });

  const rainMesh = new Mesh(geometry, material);
  rainMesh.frustumCulled = false;
  rainMesh.renderOrder = 10;

  const mistCount = 26;
  const mistGeo = new InstancedBufferGeometry();
  mistGeo.setAttribute("position", new BufferAttribute(positions, 3));
  mistGeo.setAttribute("uv", new BufferAttribute(uvs, 2));
  mistGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const mSeed = new Float32Array(mistCount * 4);
  for (let i = 0; i < mistCount; i++) {
    mSeed[i * 4 + 0] = (rng() - 0.5) * 5.2;
    mSeed[i * 4 + 1] = 0.35 + rng() * 2.2;
    mSeed[i * 4 + 2] = -2.5 - rng() * 22.0;
    mSeed[i * 4 + 3] = rng();
  }
  mistGeo.setAttribute("aMist", new InstancedBufferAttribute(mSeed, 4));
  mistGeo.instanceCount = mistCount;

  const mistMat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: {
      uTime: uniforms.uTime,
      uCameraPos: uniforms.uCameraPos,
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCameraPos;
      attribute vec4 aMist;
      varying vec2 vUv;
      varying float vSeed;
      varying float vFade;
      void main() {
        vUv = uv;
        vSeed = aMist.w;
        float drift = mod(aMist.x + uTime * (0.14 + aMist.w * 0.12) + 3.5, 7.0) - 3.5;
        vec3 center = vec3(drift, aMist.y + sin(uTime * 0.5 + aMist.w * 6.2) * 0.15, aMist.z);
        float dist = length(uCameraPos - center);
        vFade = smoothstep(5.5, 10.5, dist) * smoothstep(28.0, 12.0, dist);
        vec3 toCam = normalize(uCameraPos - center);
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
        vec3 up = cross(toCam, right);
        float sz = 2.8 + aMist.w * 2.6;
        vec3 world = center + right * (position.x * sz * 1.4) + up * (position.y * sz * 0.75);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying float vSeed;
      varying float vFade;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
      }
      void main() {
        float d = length((vUv - 0.5) * vec2(1.0, 1.35));
        float radial = smoothstep(0.5, 0.08, d);
        float n = noise(vUv * 3.8 + vec2(uTime * 0.12 + vSeed * 10.0, vSeed * 5.0));
        float a = radial * n * 0.055 * vFade;
        gl_FragColor = vec4(vec3(0.16, 0.22, 0.30), a);
      }
    `,
  });

  const mistMesh = new Mesh(mistGeo, mistMat);
  mistMesh.frustumCulled = false;
  mistMesh.renderOrder = 7;

  return {
    rainMesh,
    mistMesh,
    update(
      t: number,
      camera: PerspectiveCamera,
      anchors: AlleyLightAnchor[],
      lightning = 0,
      timeScale = 1.0,
    ) {
      uniforms.uTime.value = t;
      uniforms.uCameraPos.value.copy(camera.position);
      uniforms.uLightning.value = lightning;
      const ts = Math.max(0.0, Math.min(1.0, timeScale));
      uniforms.uLength.value = 0.055 + (0.48 - 0.055) * ts;
      uniforms.uWidth.value = 0.0082 + (0.0038 - 0.0082) * ts;
      uniforms.uOpacity.value = 0.34 + (0.16 - 0.34) * ts;
      const n = Math.min(anchors.length, MAX_LIGHTS);
      uniforms.uLightCount.value = n;
      for (let i = 0; i < n; i++) {
        lightPositions[i].copy(anchors[i].position);
        lightColors[i].copy(anchors[i].color);
        lightParams[i * 2] = anchors[i].intensity;
        lightParams[i * 2 + 1] = anchors[i].radius;
      }
    },
  };
}
