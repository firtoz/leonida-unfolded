#!/usr/bin/env bash
set -euo pipefail
source_dir="$(cd "$(dirname "$0")" && pwd)"
if pkg-config --exists opencv4; then
  libraries=opencv4
elif pkg-config --exists opencv5; then
  libraries=opencv5
else
  echo 'Install the OpenCV development package with an opencv4 or opencv5 pkg-config entry.' >&2
  exit 1
fi
read -r -a compiler_flags <<< "$(pkg-config --cflags "$libraries")"
read -r -a library_flags <<< "$(pkg-config --libs-only-L "$libraries")" || true
"${CXX:-c++}" -O2 -std=c++17 "${compiler_flags[@]}" "$source_dir/features.cpp" "${library_flags[@]}" -lopencv_features$([[ "$libraries" == opencv4 ]] && printf 2d) -lopencv_video -lopencv_imgproc -lopencv_core -o "${1:?Output executable path required}"
