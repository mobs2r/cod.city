// Lightweight aerial perspective, composed with native lightmaps/material layers.
// No screen-sized render targets, bloom pyramid or per-frame shader recompiles.
export function atmosphereProfile(map = '', outdoor = true) {
  const name = String(map).toLowerCase();
  const theatre = /zombie_theater|kino/.test(name);
  if (theatre || !outdoor) return { kind: 'interior', exposure: 1.05, density: .000045, fog: [.018, .026, .024], near: 1800, far: 6000, falloff: .0025, ambientScale: 1, sunScale: 1, hemisphere: .38 };
  // Array's overcast sky and Summit's brighter, broken cloud cover share
  // snow, but not a single flat grey lighting preset. Retail lightmaps remain
  // authoritative; these values tune unbaked props and aerial perspective.
  if (/mp_array/.test(name)) return { kind: 'alpine', exposure: 1.03, density: .00021, fog: [.19, .26, .31], near: 1500, far: 6800, falloff: .0015, ambientScale: .96, sunScale: .88, hemisphere: .56 };
  if (/mp_mountain|summit/.test(name)) return { kind: 'alpine', exposure: 1.07, density: .00015, fog: [.28, .31, .35], near: 1900, far: 7500, falloff: .0015, ambientScale: 1, sunScale: 1, hemisphere: .5 };
  if (/snow/.test(name)) return { kind: 'alpine', exposure: 1.04, density: .00017, fog: [.24, .30, .34], near: 1800, far: 7200, falloff: .0014, ambientScale: 1, sunScale: 1, hemisphere: .5 };
  return { kind: 'daylight', exposure: 1.07, density: .000085, fog: [.17, .23, .27], near: 2800, far: 10000, falloff: .0018, ambientScale: 1, sunScale: 1, hemisphere: .5 };
}

export function createMapAtmosphere(THREE, { map, outdoor, sunDirection = [.3, .4, .86], sunColor = [.82, .76, .67], baseHeight = 0 } = {}) {
  const profile = atmosphereProfile(map, outdoor);
  const uniforms = {
    codHazeDensity: { value: profile.density }, codHazeBase: { value: baseHeight }, codHazeFalloff: { value: profile.falloff },
    codHazeSun: { value: new THREE.Vector3(...sunDirection).normalize() },
    codHazeSunColor: { value: new THREE.Color(...sunColor) },
    codFlashOrigin: { value: new THREE.Vector3() }, codFlashDirection: { value: new THREE.Vector3(1, 0, 0) },
    codFlashStrength: { value: 0 },
  };
  const seen = new WeakSet();
  function decorate(material) {
    if (!material || material.fog === false || material.transparent || seen.has(material)) return material;
    seen.add(material);
    const compile = material.onBeforeCompile, cacheKey = material.customProgramCacheKey?.bind(material);
    material.onBeforeCompile = function(shader, renderer) {
      compile?.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = 'varying vec3 vCodHazeWorld;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
        vec4 codHazeWorld = vec4(transformed, 1.0);
        #ifdef USE_BATCHING
          codHazeWorld = batchingMatrix * codHazeWorld;
        #endif
        #ifdef USE_INSTANCING
          codHazeWorld = instanceMatrix * codHazeWorld;
        #endif
        vCodHazeWorld = (modelMatrix * codHazeWorld).xyz;`);
      shader.fragmentShader = `varying vec3 vCodHazeWorld;
        uniform float codHazeDensity, codHazeBase, codHazeFalloff;
        uniform vec3 codHazeSun, codHazeSunColor;
        uniform vec3 codFlashOrigin, codFlashDirection;
        uniform float codFlashStrength;
        ` + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `#include <fog_fragment>
        if (codFlashStrength > 0.0) {
          vec3 codFlashRay = vCodHazeWorld - codFlashOrigin;
          float codFlashDistance = length(codFlashRay);
          float codFlashCone = smoothstep(0.89, 0.965, dot(codFlashRay / max(codFlashDistance, 0.001), codFlashDirection));
          float codFlashFade = 1.0 - smoothstep(90.0, 670.0, codFlashDistance);
          gl_FragColor.rgb += vec3(0.62, 0.96, 0.80) * codFlashCone * codFlashFade * codFlashStrength;
        }
        #ifdef USE_FOG
          vec3 codHazeRay = vCodHazeWorld - cameraPosition;
          float codHazeDistance = length(codHazeRay);
          float codHazeHeight = max(0.0, (vCodHazeWorld.z + cameraPosition.z) * 0.5 - codHazeBase);
          float codHazeAmount = min(0.32, (1.0 - exp(-codHazeDistance * codHazeDensity)) * exp(-codHazeHeight * codHazeFalloff));
          float codHazePhase = pow(max(0.0, dot(codHazeRay / max(codHazeDistance, 0.001), codHazeSun)), 8.0);
          vec3 codHazeColor = mix(fogColor, codHazeSunColor, codHazePhase * 0.24);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, codHazeColor, codHazeAmount);
        #endif`);
    };
    const priorKey = cacheKey?.() ?? '';
    material.customProgramCacheKey = () => priorKey + '|cod-height-haze-flash-v2';
    return material;
  }
  function setFlashlight(position, direction, active) {
    const valid = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
    if (!active || !valid(position) || !valid(direction)) { uniforms.codFlashStrength.value = 0; return; }
    uniforms.codFlashOrigin.value.set(...position);
    uniforms.codFlashDirection.value.set(...direction).normalize();
    uniforms.codFlashStrength.value = 1;
  }
  return { profile, decorate, setFlashlight };
}
