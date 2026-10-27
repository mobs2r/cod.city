// Lightweight grade, bloom, vignette, and edge smoothing.
// The scene stays on the renderer's own ACES path when this chain is off,
// so a low-spec or Wii-pointer frame does not allocate render targets.
// Shaders are original. FXAA is a short luma-edge blend. SMAA is a longer
// search along the same edge, not the full Jimenez lookup-texture pass.

const VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const gradeShader = encode => `
uniform sampler2D tDiffuse;
uniform sampler2D tBloom;
uniform float exposure;
uniform float bloomStrength;
uniform float vignette;
varying vec2 vUv;
vec3 aces(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 grade(vec3 color) {
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = mix(vec3(luma), color, 1.06);
  color = (color - 0.5) * 1.05 + 0.5;
  float lift = smoothstep(0.05, 0.72, luma);
  color *= mix(vec3(1.03, 0.98, 0.93), vec3(0.96, 0.98, 1.03), lift);
  return clamp(color, 0.0, 1.0);
}
void main() {
  vec3 color = texture2D(tDiffuse, vUv).rgb;
  color += texture2D(tBloom, vUv).rgb * bloomStrength;
  color = grade(aces(color * exposure));
  float edge = length(vUv - 0.5);
  color *= mix(1.0, 0.8, vignette * smoothstep(0.38, 0.92, edge));
  gl_FragColor = vec4(color, 1.0);
  ${encode ? '#include <colorspace_fragment>' : ''}
}
`;

const EXTRACT = `
uniform sampler2D tDiffuse;
uniform float threshold;
varying vec2 vUv;
void main() {
  vec3 color = texture2D(tDiffuse, vUv).rgb;
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float keep = smoothstep(threshold, threshold + 0.45, luma);
  gl_FragColor = vec4(color * keep, 1.0);
}
`;

const BLUR = `
uniform sampler2D tDiffuse;
uniform vec2 direction;
varying vec2 vUv;
void main() {
  vec3 color = texture2D(tDiffuse, vUv).rgb * 0.227027;
  color += texture2D(tDiffuse, vUv + direction * 1.384615).rgb * 0.316216;
  color += texture2D(tDiffuse, vUv - direction * 1.384615).rgb * 0.316216;
  color += texture2D(tDiffuse, vUv + direction * 3.230769).rgb * 0.070270;
  color += texture2D(tDiffuse, vUv - direction * 3.230769).rgb * 0.070270;
  gl_FragColor = vec4(color, 1.0);
}
`;

const AA = `
uniform sampler2D tDiffuse;
uniform vec2 texel;
uniform float reach;
varying vec2 vUv;
float luma(vec3 color) { return dot(color, vec3(0.299, 0.587, 0.114)); }
void main() {
  vec3 center = texture2D(tDiffuse, vUv).rgb;
  float l = luma(center);
  float lL = luma(texture2D(tDiffuse, vUv + vec2(-texel.x, 0.0)).rgb);
  float lR = luma(texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb);
  float lU = luma(texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb);
  float lD = luma(texture2D(tDiffuse, vUv + vec2(0.0, -texel.y)).rgb);
  float horizontal = abs(lL - lR);
  float vertical = abs(lU - lD);
  float edge = horizontal + vertical;
  vec2 axis = horizontal >= vertical ? vec2(texel.x, 0.0) : vec2(0.0, texel.y);
  vec3 sum = center;
  float weight = 1.0;
  if (edge > 0.035) {
    for (int i = 1; i <= 6; i++) {
      if (float(i) > reach) break;
      vec3 a = texture2D(tDiffuse, vUv + axis * float(i)).rgb;
      vec3 b = texture2D(tDiffuse, vUv - axis * float(i)).rgb;
      float fade = 1.0 / (1.0 + float(i));
      sum += (a + b) * fade;
      weight += 2.0 * fade;
      if (reach > 1.5 && abs(luma(a) - luma(b)) < 0.02) break;
    }
  }
  float blend = smoothstep(0.035, 0.18, edge) * (reach > 1.5 ? 0.82 : 0.62);
  gl_FragColor = vec4(mix(center, sum / weight, blend), 1.0);
  #include <colorspace_fragment>
}
`;

function makeTarget(THREE, w, h, type, depth) {
  const target = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type, depthBuffer: depth, stencilBuffer: false,
  });
  target.texture.colorSpace = THREE.LinearSRGBColorSpace;
  target.texture.minFilter = THREE.LinearFilter;
  target.texture.magFilter = THREE.LinearFilter;
  target.texture.generateMipmaps = false;
  return target;
}

function material(THREE, fragment, uniforms) {
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, fragmentShader: fragment, depthTest: false, depthWrite: false,
  });
  mat.toneMapped = false;
  mat.fog = false;
  return mat;
}

export function createFeelPost(THREE, renderer) {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  mesh.frustumCulled = false;
  scene.add(mesh);
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  black.needsUpdate = true;
  const grade = material(THREE, gradeShader(false), {
    tDiffuse: { value: black }, tBloom: { value: black }, exposure: { value: 1.05 }, bloomStrength: { value: 0 }, vignette: { value: 1 },
  });
  const gradeScreen = material(THREE, gradeShader(true), grade.uniforms);
  const extract = material(THREE, EXTRACT, { tDiffuse: { value: black }, threshold: { value: 1.05 } });
  const blur = material(THREE, BLUR, { tDiffuse: { value: black }, direction: { value: new THREE.Vector2() } });
  const aa = material(THREE, AA, { tDiffuse: { value: black }, texel: { value: new THREE.Vector2() }, reach: { value: 1 } });
  let colorTarget = null, ldrTarget = null, bloomA = null, bloomB = null;
  let width = 0, height = 0, failed = false, mapped = 'aces', slow = 0, fast = 0, fallback = false;
  const floatType = renderer.capabilities?.isWebGL2 && THREE.HalfFloatType ? THREE.HalfFloatType : THREE.UnsignedByteType;

  function ensure(w, h) {
    if (colorTarget && w === width && h === height) return;
    colorTarget?.dispose(); ldrTarget?.dispose(); bloomA?.dispose(); bloomB?.dispose();
    width = w; height = h;
    colorTarget = makeTarget(THREE, w, h, floatType, true);
    ldrTarget = makeTarget(THREE, w, h, THREE.UnsignedByteType, false);
    const bw = Math.max(1, w >> 2), bh = Math.max(1, h >> 2);
    bloomA = makeTarget(THREE, bw, bh, floatType, false);
    bloomB = makeTarget(THREE, bw, bh, floatType, false);
  }

  function blit(mat, target) {
    mesh.material = mat;
    renderer.setRenderTarget(target);
    if (!target) renderer.clear();
    renderer.render(scene, camera);
  }

  function useMapping(mode) {
    if (mapped === mode || !THREE.ACESFilmicToneMapping || !THREE.NoToneMapping) return;
    mapped = mode;
    renderer.toneMapping = mode === 'filmic' ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
  }

  return {
    get fallback() { return fallback; },
    note(ms) {
      if (!Number.isFinite(ms) || ms <= 0 || ms > 250) return;
      if (ms > 22) { slow++; fast = 0; if (slow > 40) fallback = true; }
      else if (ms < 16) { fast++; slow = 0; if (fast > 180) fallback = false; }
      else { slow = 0; fast = 0; }
    },
    direct() { useMapping('aces'); },
    present(draw, { feel, elapsed } = {}) {
      if (failed || !feel?.post) return false;
      this.note(elapsed);
      if (fallback) return false;
      const w = renderer.domElement?.width || 0;
      const h = renderer.domElement?.height || 0;
      if (w < 2 || h < 2) return false;
      const previous = renderer.getRenderTarget();
      try {
        ensure(w, h);
        useMapping('filmic');
        renderer.setRenderTarget(colorTarget);
        renderer.clear();
        draw();
        let bloomTex = black;
        if (feel.bloom && floatType === THREE.HalfFloatType) {
          extract.uniforms.tDiffuse.value = colorTarget.texture;
          blit(extract, bloomA);
          blur.uniforms.tDiffuse.value = bloomA.texture;
          blur.uniforms.direction.value.set(1.2 / bloomA.width, 0);
          blit(blur, bloomB);
          blur.uniforms.tDiffuse.value = bloomB.texture;
          blur.uniforms.direction.value.set(0, 1.2 / bloomA.height);
          blit(blur, bloomA);
          bloomTex = bloomA.texture;
        }
        grade.uniforms.tDiffuse.value = colorTarget.texture;
        grade.uniforms.tBloom.value = bloomTex;
        grade.uniforms.exposure.value = Number.isFinite(renderer.toneMappingExposure) ? renderer.toneMappingExposure : 1.05;
        grade.uniforms.bloomStrength.value = bloomTex === black ? 0 : 0.26;
        grade.uniforms.vignette.value = feel.vignette ? 1 : 0;
        if (feel.aa) {
          blit(grade, ldrTarget);
          aa.uniforms.tDiffuse.value = ldrTarget.texture;
          aa.uniforms.texel.value.set(1 / w, 1 / h);
          aa.uniforms.reach.value = feel.aa >= 2 ? 6 : 1;
          blit(aa, null);
        } else blit(gradeScreen, null);
        return true;
      } catch (error) {
        console.warn('Post chain unavailable:', error?.message || error);
        failed = true;
        renderer.setRenderTarget(previous);
        useMapping('aces');
        return false;
      }
    },
    dispose() {
      colorTarget?.dispose(); ldrTarget?.dispose(); bloomA?.dispose(); bloomB?.dispose();
      grade.dispose(); gradeScreen.dispose(); extract.dispose(); blur.dispose(); aa.dispose();
      mesh.geometry.dispose(); black.dispose();
    },
  };
}
