import {
  Scene,
  PerspectiveCamera,
  WebGLRenderer,
  WebGLRenderTarget,
  HalfFloatType,
  DepthTexture,
  UnsignedIntType,
  Vector2,
  LinearFilter,
  Object3D,
  MeshBasicMaterial,
  ShaderMaterial,
  Color,
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";

const HDRBokehBreakdownShader = {
  uniforms: {
    tColor: { value: null },
    tDepth: { value: null },
    tAO: { value: null },
    tNormal: { value: null },
    tWire: { value: null },
    uResolution: { value: new Vector2(1920, 1080) },
    uNear: { value: 0.25 },
    uFar: { value: 75.0 },
    uFocusDist: { value: 7.5 },
    uFocalRange: { value: 4.5 },
    uMaxBlur: { value: 0.0065 },
    uAOStrength: { value: 0.88 },
    uWipeActive: { value: 0.0 },
    uWipeIn: { value: -0.2 },
    uWipeOut: { value: -0.2 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tColor;
    uniform sampler2D tDepth;
    uniform sampler2D tAO;
    uniform sampler2D tNormal;
    uniform sampler2D tWire;
    uniform vec2 uResolution;
    uniform float uNear;
    uniform float uFar;
    uniform float uFocusDist;
    uniform float uFocalRange;
    uniform float uMaxBlur;
    uniform float uAOStrength;
    uniform float uWipeActive;
    uniform float uWipeIn;
    uniform float uWipeOut;

    varying vec2 vUv;

    float linearizeDepth(float d) {
      float z = d * 2.0 - 1.0;
      return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
    }

    vec3 sampleSceneWithAO(vec2 uv) {
      vec3 col = texture2D(tColor, uv).rgb;
      if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);
      col = clamp(col, vec3(0.0), vec3(24.0));
      float ao = clamp(texture2D(tAO, uv).r, 0.0, 1.0);
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float emissiveMask = smoothstep(0.65, 2.5, lum);
      float aoFactor = mix(mix(1.0, ao, uAOStrength), 1.0, emissiveMask);
      return col * aoFactor;
    }

    float computeCoC(vec2 uv) {
      float d = linearizeDepth(texture2D(tDepth, uv).x);
      return clamp((abs(d - uFocusDist) - uFocalRange * 0.28) / uFocalRange, 0.0, 1.0);
    }

    vec3 computeBokehPBR(vec2 uv) {
      float centerCoC = computeCoC(uv);
      vec3 centerCol = sampleSceneWithAO(uv);
      if (centerCoC < 0.015) return centerCol;

      float aspect = uResolution.x / max(uResolution.y, 1.0);
      vec2 rad = vec2(uMaxBlur / aspect, uMaxBlur) * centerCoC;
      vec3 acc = centerCol;
      float totalW = 1.0;

      for (int i = 1; i <= 28; i++) {
        float fi = float(i);
        float r = sqrt(fi / 28.5);
        float theta = fi * 2.39996323;
        vec2 suv = clamp(uv + vec2(cos(theta), sin(theta)) * rad * r, vec2(0.001), vec2(0.999));
        vec3 scol = sampleSceneWithAO(suv);
        float scoc = computeCoC(suv);
        float lum = dot(scol, vec3(0.2126, 0.7152, 0.0722));
        float bokehBoost = 1.0 + clamp(lum - 0.75, 0.0, 6.0) * 0.55;
        float guard = smoothstep(r * centerCoC - 0.25, r * centerCoC + 0.15, max(scoc, centerCoC * 0.5));
        float w = bokehBoost * (0.32 + 0.68 * guard);
        acc += scol * w;
        totalW += w;
      }
      return acc / max(totalW, 0.001);
    }

    void main() {
      vec3 pbrCol = computeBokehPBR(vUv);

      if (uWipeActive <= 0.001) {
        gl_FragColor = vec4(pbrCol, 1.0);
        return;
      }

      float diag = vUv.x * 0.80 + (1.0 - vUv.y) * 0.20;

      float ao = clamp(texture2D(tAO, vUv).r, 0.001, 1.0);
      vec3 rawNorm = texture2D(tNormal, vUv).xyz;
      if (any(isnan(rawNorm)) || any(isinf(rawNorm))) rawNorm = vec3(0.5, 0.5, 1.0);
      vec3 nTex = clamp(rawNorm, 0.0, 1.0) * 2.0 - 1.0;
      float rawD = texture2D(tDepth, vUv).x;
      float skyMask = step(0.9995, rawD);

      // Guard pow() base > 0 to avoid NaN propagation on Metal ANGLE when ao == 0
      float clayKey = clamp(nTex.x * 0.28 + nTex.y * 0.62 + nTex.z * 0.48, 0.0, 1.0);
      float clayRim = pow(max(1.0 - abs(nTex.z), 0.001), 2.2) * 0.28;
      float clayShade = 0.34 + 0.56 * clayKey + clayRim;
      vec3 clayCol = vec3(0.18, 0.22, 0.29) * clayShade * pow(max(ao, 0.001), 1.45);
      clayCol = mix(clayCol, vec3(0.025, 0.038, 0.06), skyMask);

      float wireAlpha = clamp(texture2D(tWire, vUv).r, 0.0, 1.0);
      vec3 wireLineCol = vec3(0.20, 0.78, 1.12);
      vec3 wireClayLayer = mix(clayCol, wireLineCol, clamp(wireAlpha * 0.78, 0.0, 1.0));

      float pbrLum = dot(pbrCol, vec3(0.2126, 0.7152, 0.0722));
      float sparkGlowMask = smoothstep(1.15, 3.2, pbrLum);
      wireClayLayer = mix(wireClayLayer, pbrCol, sparkGlowMask * 0.94);

      float mIn  = smoothstep(uWipeIn + 0.004, uWipeIn - 0.004, diag);
      float mOut = smoothstep(uWipeOut + 0.004, uWipeOut - 0.004, diag);

      vec3 outCol = pbrCol;
      outCol = mix(outCol, wireClayLayer, mIn);
      outCol = mix(outCol, pbrCol, mOut);

      float dIn  = clamp((diag - uWipeIn) * 420.0, -12.0, 12.0);
      float dOut = clamp((diag - uWipeOut) * 420.0, -12.0, 12.0);
      float lineIn  = exp(-dIn * dIn) * step(-0.02, uWipeIn) * step(uWipeIn, 1.02);
      float lineOut = exp(-dOut * dOut) * step(-0.02, uWipeOut) * step(uWipeOut, 1.02);

      outCol += vec3(0.38, 1.35, 2.05) * lineIn;
      outCol += vec3(2.05, 1.28, 0.45) * lineOut;

      if (any(isnan(outCol)) || any(isinf(outCol))) outCol = pbrCol;
      outCol = clamp(outCol, vec3(0.0), vec3(24.0));

      gl_FragColor = vec4(outCol, 1.0);
    }
  `,
};

const FilmicGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uExposure: { value: 0.88 },
    uChroma: { value: 0.0011 },
    uVignette: { value: 0.38 },
    uGrain: { value: 0.024 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uExposure;
    uniform float uChroma;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;

    vec3 acesFilm(vec3 x) {
      float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 dir = vUv - 0.5;
      float r2 = dot(dir, dir);
      vec2 lensUV = 0.5 + dir * (1.0 - 0.025 * r2);
      float ca = uChroma * r2 * 3.5;

      vec3 hdr;
      hdr.r = texture2D(tDiffuse, clamp(lensUV - dir * ca, 0.001, 0.999)).r;
      hdr.g = texture2D(tDiffuse, clamp(lensUV, 0.001, 0.999)).g;
      hdr.b = texture2D(tDiffuse, clamp(lensUV + dir * ca, 0.001, 0.999)).b;

      hdr *= uExposure;

      float lum = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowGrade = vec3(0.88, 0.96, 1.12);
      vec3 hiGrade = vec3(1.04, 0.99, 0.94);
      hdr *= mix(shadowGrade, hiGrade, clamp(lum / (lum + 0.45), 0.0, 1.0));

      vec3 sdr = acesFilm(hdr);
      sdr = mix(sdr, smoothstep(0.01, 0.995, sdr), 0.18);
      float luma = dot(sdr, vec3(0.299, 0.587, 0.114));
      sdr = mix(vec3(luma), sdr, 1.06);

      sdr = pow(max(sdr, vec3(0.0)), vec3(1.0 / 2.2));

      float vig = smoothstep(0.28, 0.86, length(dir));
      sdr *= 1.0 - vig * uVignette;

      float g = (hash(vUv * 680.0 + fract(uTime * 11.73)) - 0.5) * uGrain * (1.0 - luma * 0.55);
      sdr = clamp(sdr + g, 0.0, 1.0);

      gl_FragColor = vec4(sdr, 1.0);
    }
  `,
};

export interface WipeState {
  active: number;
  wipeIn: number;
  wipeOut: number;
}

export function createPostPipeline(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: PerspectiveCamera,
  width: number,
  height: number,
) {
  const ss = 1.3;
  const makeSceneRT = (w: number, h: number) => {
    const sw = Math.floor(w * ss);
    const sh = Math.floor(h * ss);
    const depthTex = new DepthTexture(sw, sh, UnsignedIntType);
    return new WebGLRenderTarget(sw, sh, {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthTexture: depthTex,
      depthBuffer: true,
    });
  };

  const sceneRT = makeSceneRT(width, height);

  const wireframeRT = new WebGLRenderTarget(width, height, {
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: true,
  });

  const depthBlockerMat = new MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
  });

  const wireLineMat = new ShaderMaterial({
    wireframe: true,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    vertexShader: /* glsl */ `
      varying float vCamDist;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vCamDist = -mv.z;
        vec4 clip = projectionMatrix * mv;
        // Bias clip.z slightly so front-facing triangle edges pass the depth prepass
        clip.z -= 0.0006 * clip.w;
        gl_Position = clip;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vCamDist;
      void main() {
        float distFade = smoothstep(32.0, 4.0, vCamDist) * 0.72 + 0.18;
        gl_FragColor = vec4(vec3(distFade), 1.0);
      }
    `,
  });

  const gtaoPass = new GTAOPass(scene, camera, width, height);
  gtaoPass.output = GTAOPass.OUTPUT.Denoise;
  gtaoPass.updateGtaoMaterial({
    radius: 0.48,
    distanceExponent: 1.4,
    thickness: 1.0,
    scale: 1.15,
    samples: 18,
    distanceFallOff: 1.0,
    screenSpaceRadius: false,
  });
  gtaoPass.updatePdMaterial({
    lumaPhi: 10.0,
    depthPhi: 2.0,
    normalPhi: 3.0,
    radius: 4.0,
    radiusExponent: 1.0,
    rings: 2.0,
    samples: 16.0,
  });
  const dummyReadRT = new WebGLRenderTarget(4, 4);
  const aoWriteRT = new WebGLRenderTarget(width, height, {
    minFilter: LinearFilter,
    magFilter: LinearFilter,
  });

  const composerRT = new WebGLRenderTarget(width, height, {
    type: HalfFloatType,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
  });
  const composer = new EffectComposer(renderer, composerRT);

  const bokehAOPass = new ShaderPass(HDRBokehBreakdownShader);
  bokehAOPass.uniforms.tColor.value = sceneRT.texture;
  bokehAOPass.uniforms.tDepth.value = sceneRT.depthTexture;
  bokehAOPass.uniforms.uResolution.value.set(width, height);
  composer.addPass(bokehAOPass);

  const bloomPass = new UnrealBloomPass(new Vector2(width, height), 0.28, 0.72, 0.88);
  composer.addPass(bloomPass);

  const gradePass = new ShaderPass(FilmicGradeShader);
  composer.addPass(gradePass);

  const prevClearColor = new Color();

  return {
    get sceneWidth() {
      return sceneRT.width;
    },
    get sceneHeight() {
      return sceneRT.height;
    },
    bloomPass,
    gradePass,
    setSize(w: number, h: number) {
      sceneRT.setSize(Math.floor(w * ss), Math.floor(h * ss));
      wireframeRT.setSize(w, h);
      gtaoPass.setSize(w, h);
      aoWriteRT.setSize(w, h);
      composer.setSize(w, h);
      bloomPass.setSize(w, h);
      bokehAOPass.uniforms.uResolution.value.set(w, h);
    },
    render(
      t: number,
      focusDist: number,
      focalRange: number,
      maxBlur: number,
      hideDuringAO: Object3D[],
      wipe: WipeState = { active: 0, wipeIn: -0.2, wipeOut: -0.2 },
    ) {
      for (const o of hideDuringAO) o.visible = false;
      gtaoPass.render(renderer, aoWriteRT, dummyReadRT, 0.016, false);

      if (wipe.active > 0.001) {
        const prevTarget = renderer.getRenderTarget();
        const prevBg = scene.background;
        const prevOverride = scene.overrideMaterial;
        const prevAutoClear = renderer.autoClear;
        renderer.getClearColor(prevClearColor);
        const prevClearAlpha = renderer.getClearAlpha();

        // Keep autoClear off so the wireframe pass tests against the prepass depth buffer
        renderer.autoClear = false;
        scene.background = null;
        renderer.setRenderTarget(wireframeRT);
        renderer.setClearColor(0x000000, 0.0);
        renderer.clear(true, true, false);

        scene.overrideMaterial = depthBlockerMat;
        renderer.render(scene, camera);

        scene.overrideMaterial = wireLineMat;
        renderer.render(scene, camera);

        renderer.autoClear = prevAutoClear;
        scene.overrideMaterial = prevOverride;
        scene.background = prevBg;
        renderer.setClearColor(prevClearColor, prevClearAlpha);
        renderer.setRenderTarget(prevTarget);
      }

      for (const o of hideDuringAO) o.visible = true;

      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(sceneRT);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(prev);

      bokehAOPass.uniforms.tColor.value = sceneRT.texture;
      bokehAOPass.uniforms.tDepth.value = sceneRT.depthTexture;
      bokehAOPass.uniforms.tAO.value = gtaoPass.gtaoMap;
      bokehAOPass.uniforms.tNormal.value = (gtaoPass as any).normalTexture;
      bokehAOPass.uniforms.tWire.value = wireframeRT.texture;
      bokehAOPass.uniforms.uNear.value = camera.near;
      bokehAOPass.uniforms.uFar.value = camera.far;
      bokehAOPass.uniforms.uFocusDist.value = focusDist;
      bokehAOPass.uniforms.uFocalRange.value = focalRange;
      bokehAOPass.uniforms.uMaxBlur.value = maxBlur;
      bokehAOPass.uniforms.uWipeActive.value = wipe.active;
      bokehAOPass.uniforms.uWipeIn.value = wipe.wipeIn;
      bokehAOPass.uniforms.uWipeOut.value = wipe.wipeOut;

      gradePass.uniforms.uTime.value = t;
      composer.render();
    },
  };
}
