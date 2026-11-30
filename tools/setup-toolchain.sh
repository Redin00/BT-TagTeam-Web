#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLCHAIN_DIR="${ROOT_DIR}/.toolchain"
EMSDK_DIR="${TOOLCHAIN_DIR}/emsdk"
SDL3_SRC_DIR="${TOOLCHAIN_DIR}/sdl3-src"
SDL3_BUILD_DIR="${TOOLCHAIN_DIR}/sdl3-build"
SDL3_INSTALL_DIR="${TOOLCHAIN_DIR}/sdl3-wasm32"
SDL3_BRANCH="${SDL3_BRANCH:-release-3.4.x}"

mkdir -p "${TOOLCHAIN_DIR}"

if [[ ! -d "${EMSDK_DIR}/.git" ]]; then
  echo "[toolchain] Cloning emsdk into ${EMSDK_DIR}..."
  git clone --depth 1 https://github.com/emscripten-core/emsdk.git "${EMSDK_DIR}"
fi

if [[ ! -d "${EMSDK_DIR}/upstream/emscripten" ]]; then
  echo "[toolchain] Installing & activating latest Emscripten SDK..."
  "${EMSDK_DIR}/emsdk" install latest
  "${EMSDK_DIR}/emsdk" activate latest
else
  echo "[toolchain] Emscripten SDK already installed; ensuring latest is active..."
  "${EMSDK_DIR}/emsdk" activate latest >/dev/null
fi

# shellcheck source=/dev/null
source "${EMSDK_DIR}/emsdk_env.sh"

echo "[toolchain] emcc: $(emcc --version | head -n 1)"

if [[ ! -f "${SDL3_INSTALL_DIR}/lib/libSDL3.a" || ! -f "${SDL3_INSTALL_DIR}/include/SDL3/SDL.h" ]]; then
  if [[ ! -d "${SDL3_SRC_DIR}/.git" ]]; then
    echo "[toolchain] Cloning SDL3 (${SDL3_BRANCH}) into ${SDL3_SRC_DIR}..."
    git clone --depth 1 --branch "${SDL3_BRANCH}" https://github.com/libsdl-org/SDL.git "${SDL3_SRC_DIR}"
  fi

  echo "[toolchain] Configuring SDL3 static library for wasm32 (pthreads + simd128)..."
  rm -rf "${SDL3_BUILD_DIR}"
  emcmake cmake -S "${SDL3_SRC_DIR}" -B "${SDL3_BUILD_DIR}" \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_INSTALL_PREFIX="${SDL3_INSTALL_DIR}" \
    -DSDL_SHARED=OFF \
    -DSDL_STATIC=ON \
    -DSDL_TESTS=OFF \
    -DSDL_EXAMPLES=OFF \
    -DSDL_PTHREADS=ON \
    -DSDL_UNIX_CONSOLE_BUILD=OFF \
    -DCMAKE_C_FLAGS="-pthread -msimd128 -O2" \
    -DCMAKE_CXX_FLAGS="-pthread -msimd128 -O2"

  JOBS="$(nproc 2>/dev/null || echo 4)"
  echo "[toolchain] Building & installing SDL3 (${JOBS} jobs)..."
  cmake --build "${SDL3_BUILD_DIR}" -j "${JOBS}"
  cmake --install "${SDL3_BUILD_DIR}"
else
  echo "[toolchain] SDL3 wasm32 already built at ${SDL3_INSTALL_DIR}"
fi

echo "[toolchain] Verification:"
emcc --version | head -n 1
em++ --version | head -n 1
ls -lh "${SDL3_INSTALL_DIR}/lib/libSDL3.a" "${SDL3_INSTALL_DIR}/include/SDL3/SDL.h"
echo "[toolchain] Done."
