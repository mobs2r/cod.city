// Local software-renderer/input bring-up build. This is NOT the upstream pinned binary.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const host = join(root, '.research/wasm-dolphin');
const sdk = join(root, '.runtime/toolchain/emsdk');
const python = join(sdk, 'python/3.13.3_64bit/python.exe');
const cmake = join(root, '.runtime/toolchain/python/cmake/data/bin/cmake.exe');
const ninja = join(root, '.runtime/toolchain/python/bin/ninja.exe');
const build = join(root, '.runtime/browser-core-build');
const output = join(host, 'cores/codtendo');
mkdirSync(output, { recursive: true });
const env = { ...process.env, EMSDK_PYTHON: python,
  PATH: `${join(sdk, 'upstream/emscripten')};${join(sdk, 'python/3.13.3_64bit')};${join(root, '.runtime/toolchain/python/cmake/data/bin')};${process.env.PATH}` };
const flags = '-O2 -pthread -msimd128 -DXXH_VECTOR=0 -DDOLPHIN_WEB_HOT_COUNTERS=0';
const args = [join(sdk, 'upstream/emscripten/emcmake.py'), cmake,
  '-S', join(host, 'vendor/dolphin'), '-B', build, '-GNinja', `-DCMAKE_MAKE_PROGRAM=${ninja}`,
  '-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_TRY_COMPILE_CONFIGURATION=Debug',
  '-DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY',
  '-DCMAKE_C_FLAGS_DEBUG=-O0', '-DCMAKE_CXX_FLAGS_DEBUG=-O0',
  `-DCMAKE_C_FLAGS=${flags}`, `-DCMAKE_CXX_FLAGS=${flags}`,
  '-DUSE_SYSTEM_LIBS=OFF', '-DENABLE_GENERIC=ON',
  ...['QT','NOGUI','CLI_TOOL','HEADLESS','ALSA','PULSEAUDIO','CUBEB','X11','EGL','SDL','VULKAN','LLVM','TESTS','AUTOUPDATE','ANALYTICS'].map(x=>`-DENABLE_${x}=OFF`),
  ...['UPNP','DISCORD_PRESENCE','MGBA','RETRO_ACHIEVEMENTS'].map(x=>`-DUSE_${x}=OFF`),
  '-DENCODE_FRAMEDUMPS=OFF',
  ...['OPTIM','SSE2','SSSE3','SSE41','SSE42','PCLMULQDQ','AVX2','AVX512','AVX512VNNI','VPCLMULQDQ'].map(x=>`-DWITH_${x}=OFF`),
  '-DCODTENDO_SOFTWARE_ONLY=ON',
  `-DDOLPHIN_WASM_PROJECT_ROOT=${host.replaceAll('\\','/')}`,
  `-DDOLPHIN_WASM_CORE_SOURCE=${join(host,'core/upstream/dolphin_web_core.cpp')}`,
  `-DDOLPHIN_WASM_BRIDGE_SOURCE=${join(host,'core/upstream/dolphin_web_discio.cpp')}`,
  `-DDOLPHIN_WASM_SHARED_SOURCE_DIR=${join(host,'core/upstream')}`,
  `-DDOLPHIN_WASM_OUTPUT_DIR=${output}`,
  `-DDOLPHIN_WASM_JIT_CACHE_PRE_JS=${join(host,'tools/jit-cache-prejs.js')}`,
  '-DDOLPHIN_WASM_MEMORY_PAGES=24576'];
const building = process.argv.includes('--build');
const result = building
  ? spawnSync(cmake, ['--build', build, '--target', 'dolphin_web_core', '--parallel', '6'], {env,stdio:'inherit'})
  : spawnSync(python, args, {env,stdio:'inherit'});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
if (!building) writeFileSync(join(build,'codtendo-configure.json'), JSON.stringify({
  purpose:'Wii Classic Controller input bring-up; software renderer only; not upstream baseline',
  args, output, timestamp:new Date().toISOString()
},null,2));
