#!/usr/bin/env bash
# Builds the four SDL3 shared libraries Metis needs, inside Ubuntu 22.04 (glibc 2.35).
#
# Run from the repository root:
#   docker run --rm --platform=linux/amd64 \
#     -v "$PWD:/work" -w /work \
#     -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
#     ubuntu:22.04 bash /work/packages/client-sdl/scripts/build-sdl-linux.sh
#
# Output: /work/dist/sdl-linux/libSDL3*.so.0* (stripped, RUNPATH=$ORIGIN).
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
WORK="${WORK:-/work}"
SRC=/tmp/sdl-src
OUT=/tmp/sdl-out
DEST="$WORK/dist/sdl-linux"

log() { printf '[sdl-build] %s\n' "$*"; }

log "installing build dependencies"
apt-get update
apt-get install -y --no-install-recommends \
  build-essential cmake ninja-build git ca-certificates pkg-config patchelf \
  libx11-dev libxext-dev libxrandr-dev libxi-dev libxcursor-dev libxfixes-dev \
  libxinerama-dev libxss-dev libxkbcommon-dev libxtst-dev libxrender-dev \
  libasound2-dev libpulse-dev libudev-dev libdbus-1-dev \
  libegl1-mesa-dev libgles2-mesa-dev libvulkan-dev

retry() {
  local attempt
  for attempt in 1 2 3; do
    if "$@"; then return 0; fi
    log "retrying ($attempt/3): $*"
    sleep 5
  done
  log "FAILED: $*"
  return 1
}

clone_tag() {
  local url=$1 tag=$2 dir=$3
  rm -rf "$SRC/$dir"
  retry git clone --depth 1 --branch "$tag" "$url" "$SRC/$dir"
}

submodule_init() {
  local dir=$1
  shift
  retry git -C "$SRC/$dir" submodule update --init --depth 1 "$@"
}

mkdir -p "$SRC" "$OUT"
rm -rf "$SRC"/*

# Only the vendored dependencies that are actually used are fetched: cloning every satellite
# (flac/opus/mpg123/...) is slow and fails on flaky networks.
clone_tag https://github.com/libsdl-org/SDL.git release-3.4.20 SDL
clone_tag https://github.com/libsdl-org/SDL_image.git release-3.4.8 SDL_image
clone_tag https://github.com/libsdl-org/SDL_ttf.git release-3.2.2 SDL_ttf
clone_tag https://github.com/libsdl-org/SDL_mixer.git release-3.2.4 SDL_mixer

submodule_init SDL_image external/libpng external/zlib
submodule_init SDL_ttf external/freetype
# SDL and SDL_mixer need no submodules: SDL_mixer uses header-only stb_vorbis and every other
# format/backend is disabled below.

build_install() {
  local dir=$1
  shift
  log "configuring $dir"
  cmake -S "$SRC/$dir" -B "/tmp/build-$dir" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$OUT" "$@"
  log "building $dir"
  cmake --build "/tmp/build-$dir" --parallel "$(nproc)"
  cmake --install "/tmp/build-$dir"
}

build_install SDL \
  -DSDL_SHARED=ON -DSDL_STATIC=OFF -DSDL_TESTS=OFF -DSDL_EXAMPLES=OFF -DSDL_WERROR=OFF \
  -DSDL_WAYLAND=OFF -DSDL_X11=ON

build_install SDL_image \
  -DCMAKE_PREFIX_PATH="$OUT" -DSDLIMAGE_VENDORED=ON -DSDLIMAGE_DEPS_SHARED=OFF \
  -DSDLIMAGE_PNG=ON -DSDLIMAGE_PNG_LIBPNG=ON \
  -DSDLIMAGE_ANI=OFF -DSDLIMAGE_AVIF=OFF -DSDLIMAGE_BMP=OFF -DSDLIMAGE_GIF=OFF \
  -DSDLIMAGE_JPG=OFF -DSDLIMAGE_JXL=OFF -DSDLIMAGE_LBM=OFF -DSDLIMAGE_PCX=OFF \
  -DSDLIMAGE_PNM=OFF -DSDLIMAGE_QOI=OFF -DSDLIMAGE_SVG=OFF -DSDLIMAGE_TGA=OFF \
  -DSDLIMAGE_TIF=OFF -DSDLIMAGE_WEBP=OFF -DSDLIMAGE_XCF=OFF -DSDLIMAGE_XPM=OFF \
  -DSDLIMAGE_XV=OFF -DSDLIMAGE_SAMPLES=OFF -DSDLIMAGE_TESTS=OFF

build_install SDL_ttf \
  -DCMAKE_PREFIX_PATH="$OUT" -DSDLTTF_VENDORED=ON -DSDLTTF_HARFBUZZ=OFF \
  -DSDLTTF_PLUTOSVG=OFF -DSDLTTF_SAMPLES=OFF -DSDLTTF_WERROR=OFF

build_install SDL_mixer \
  -DCMAKE_PREFIX_PATH="$OUT" -DSDLMIXER_VENDORED=ON -DSDLMIXER_DEPS_SHARED=OFF \
  -DSDLMIXER_VORBIS_STB=ON -DSDLMIXER_VORBIS_VORBISFILE=OFF -DSDLMIXER_VORBIS_TREMOR=OFF \
  -DSDLMIXER_AIFF=OFF -DSDLMIXER_AU=OFF -DSDLMIXER_VOC=OFF -DSDLMIXER_FLAC=OFF \
  -DSDLMIXER_GME=OFF -DSDLMIXER_MOD=OFF -DSDLMIXER_MP3=OFF -DSDLMIXER_MIDI=OFF \
  -DSDLMIXER_OPUS=OFF -DSDLMIXER_WAVPACK=OFF \
  -DSDLMIXER_TESTS=OFF -DSDLMIXER_EXAMPLES=OFF

log "stripping and setting RUNPATH=\$ORIGIN"
for file in "$OUT"/lib/libSDL3*.so.*; do
  [ -L "$file" ] && continue
  strip --strip-unneeded "$file"
  patchelf --set-rpath '$ORIGIN' "$file"
done

log "installed libraries:"
for file in "$OUT"/lib/libSDL3*.so.*; do
  [ -L "$file" ] && continue
  ldd "$file" || true
done

mkdir -p "$DEST"
rm -f "$DEST"/libSDL3*.so.0*
# -a keeps the libSDL3*.so.0 -> libSDL3*.so.0.x.y symlinks next to their targets.
cp -a "$OUT"/lib/libSDL3*.so.0* "$DEST"/
chown -R "${HOST_UID:-0}:${HOST_GID:-0}" "$DEST"
log "copied to $DEST:"
ls -l "$DEST"
