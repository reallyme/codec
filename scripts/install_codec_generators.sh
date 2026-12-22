#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
#
# SPDX-License-Identifier: MIT OR Apache-2.0

# Run from an immutable archive outside the candidate. The runner supplies
# only a scratch HOME and TMPDIR to the rebuild, so resolve all tools here.
set -euo pipefail
umask 077
approved="$(cd "$(dirname "$0")/.." && pwd -P)"
tools="$(dirname "$approved")"
bin="$tools/bin"
[[ "$approved" == */approved && "$approved" != "$PWD" && "$approved" != "$PWD/"* ]]
mkdir -p "$bin"
install -m 755 "$(node -p 'process.execPath')" "$bin/node"
npm ci --ignore-scripts --no-audit --no-fund --prefix "$approved/packages/ts" >&2

fetch_tool() {
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 -o "$2" "$1"
  printf '%s  %s\n' "$3" "$2" | shasum -a 256 -c - >&2
}

case "$1" in
  --installed)
    for name in buf protoc-gen-reallyme-buffa protoc-gen-reallyme-buffa-packaging; do
      install -m 755 "$(command -v "$name")" "$bin/$name"
    done
    for name in protoc protoc-gen-swift; do
      install -m 755 "$PWD/.build/codec-proto-tools/bin/$name" "$bin/$name"
    done
    ;;
  --provision)
    case "$(uname -s)-$(uname -m)" in
      Linux-x86_64)
        buf_platform=Linux-x86_64
        buf_hash=a5207dc47826c273d84ce310b803e802c44d5de7d00e999ab3f240905696a0b8
        protoc_platform=linux-x86_64
        protoc_hash=afa8f4004b4c8f446c03359258f6819d57bf061e6a92d5d52b42949a28c6ba88
        ;;
      Darwin-arm64)
        buf_platform=Darwin-arm64
        buf_hash=e911a56bc976944429e4435e754a7bcd2431354e797be622eeed891611f2664c
        protoc_platform=osx-universal_binary
        protoc_hash=98cdf5b2aabb6f02648b21e2940faca114997da183c758411000654990d60fce
        ;;
      *) exit 1 ;;
    esac
    fetch_tool "https://github.com/bufbuild/buf/releases/download/v1.76.0/buf-$buf_platform" "$bin/buf" "$buf_hash"
    chmod 755 "$bin/buf"
    fetch_tool "https://github.com/protocolbuffers/protobuf/releases/download/v37.0/protoc-37.0-$protoc_platform.zip" "$tools/protoc.zip" "$protoc_hash"
    unzip -q "$tools/protoc.zip" bin/protoc -d "$tools"
    rustup toolchain install 1.100.1 --profile minimal --component rustfmt >&2
    for package in reallyme-protoc-gen-buffa reallyme-protoc-gen-buffa-packaging; do
      cargo +1.100.1 install --root "$tools" --locked --version '=0.1.5' "$package" >&2
    done >&2
    source_dir="$tools/swift-protobuf"
    revision=d872f9c7082449ce9319f7c427afc411422be4de
    git init --quiet "$source_dir"
    git -C "$source_dir" fetch --depth 1 https://github.com/apple/swift-protobuf.git "$revision"
    test "$(git -C "$source_dir" rev-parse FETCH_HEAD)" = "$revision"
    git -C "$source_dir" checkout --detach FETCH_HEAD >&2
    swift build --package-path "$source_dir" --configuration release --product protoc-gen-swift >&2
    install -m 755 "$source_dir/.build/release/protoc-gen-swift" "$bin/protoc-gen-swift"
    ;;
  *) exit 1 ;;
esac
[[ "$("$bin/buf" --version)" == 1.76.0 ]]
ln -s "$(rustup which --toolchain 1.100.1 rustfmt)" "$bin/rustfmt"
"$bin/node" "$approved/scripts/prepare_codec_generators.mjs"
