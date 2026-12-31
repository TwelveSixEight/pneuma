#!/bin/bash
# Builds public/vendor/listener/*.wasm: TinyASR's browser engine plus Pneuma's single-pass mode (single-pass.patch).
# Needs git, Rust, and `rustup target add wasm32-unknown-unknown`. The model files are used as TinyASR ships them.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; out="$here/../../public/vendor/listener"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
git clone -q --filter=blob:none --no-checkout https://github.com/dkaraush/tinyasr.git "$tmp/src"
cd "$tmp/src"
git sparse-checkout set --no-cone '/*' '!/models/' '!/checkpoints/'
git checkout -q c2e03f2
git apply "$here/single-pass.patch"
cd web/wasm
paths="--remap-path-prefix=$HOME=/home --remap-path-prefix=$tmp=/src"
# relaxed SIMD is faster; Safari doesn't have it and takes the plain build
RUSTFLAGS="-C target-feature=+simd128,+relaxed-simd $paths" cargo build --release --target wasm32-unknown-unknown --target-dir target/relaxed
RUSTFLAGS="-C target-feature=+simd128 $paths" cargo build --release --target wasm32-unknown-unknown --target-dir target/plain
cp target/relaxed/wasm32-unknown-unknown/release/tinyasr_web.wasm "$out/engine-relaxed.wasm"
cp target/plain/wasm32-unknown-unknown/release/tinyasr_web.wasm "$out/engine.wasm"
