#!/bin/sh
# Zig 0.14.1
set -eu
cd "$(dirname "$0")"
obj=$(mktemp -d)
trap 'rm -rf "$obj"' EXIT
"${ZIG:-zig}" cc -target wasm32-wasi -O3 -Icore -c browser_engine.c -o "$obj/state.o"
"${ZIG:-zig}" c++ -target wasm32-wasi -O3 -std=c++17 -fno-exceptions -fno-rtti -mexec-model=reactor -Wl,--export=initialize -Wl,--export=exchange -Wl,--export=input_data -Wl,--export=output_data -Wl,--export=preview_note -Wl,--export=render -Wl,--export=events -Wl,--export=set_clip -Wl,--export=playhead -Wl,--strip-all "$obj/state.o" vst/host.cpp -o engine.wasm
