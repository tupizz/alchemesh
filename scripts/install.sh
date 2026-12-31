#!/bin/sh
# Install the native `alchemesh` CLI and `alchemesh-mcp` server from the latest GitHub Release.
# Linux (x86_64, aarch64; static musl) and macOS (Apple Silicon, Intel).
#
#   curl -fsSL https://raw.githubusercontent.com/tupizz/alchemesh/main/scripts/install.sh | sh
#
# Env: ALCHEMESH_VERSION=v0.4.10 (default: latest), ALCHEMESH_INSTALL_DIR (default: ~/.local/bin).
# Windows: use scripts/install.ps1. Anywhere with Node 18+: run `npx -y alchemesh`.
set -eu

REPO="tupizz/alchemesh"
VERSION="${ALCHEMESH_VERSION:-latest}"
DIR="${ALCHEMESH_INSTALL_DIR:-$HOME/.local/bin}"

os=$(uname -s)
arch=$(uname -m)
case "$arch" in
  x86_64|amd64) arch=x86_64 ;;
  arm64|aarch64) arch=aarch64 ;;
  *) echo "alchemesh: unsupported CPU '$arch'; with Node 18 or newer, run 'npx -y alchemesh' instead" >&2; exit 1 ;;
esac
case "$os" in
  Linux) asset="alchemesh-linux-$arch-musl.tar.gz" ;;
  Darwin) asset="alchemesh-macos-$arch.tar.gz" ;;
  *) echo "alchemesh: unsupported OS '$os'; on Windows run scripts/install.ps1, or with Node 18 or newer run 'npx -y alchemesh'" >&2; exit 1 ;;
esac

if [ "$VERSION" = latest ]; then
  url="https://github.com/$REPO/releases/latest/download/$asset"
else
  url="https://github.com/$REPO/releases/download/$VERSION/$asset"
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "alchemesh: downloading $url"
download() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$1" -o "$2"
  else
    wget -qO "$2" "$1"
  fi
}
download "$url" "$tmp/$asset"
download "${url%.tar.gz}.sha256" "$tmp/checksums"
expected=$(awk -v name="$asset" '$2 == name { print $1 }' "$tmp/checksums")
if command -v sha256sum >/dev/null 2>&1; then
  digest=$(sha256sum "$tmp/$asset")
else
  digest=$(shasum -a 256 "$tmp/$asset")
fi
if [ -z "$expected" ] || [ "$expected" != "${digest%% *}" ]; then
  echo "alchemesh: SHA-256 verification failed for $asset" >&2
  exit 1
fi
mkdir -p "$DIR" "$tmp/package"
tar -xzf "$tmp/$asset" -C "$tmp/package"
for bin in alchemesh alchemesh-mcp; do
  install -m 0755 "$tmp/package/$bin" "$DIR/$bin"
  echo "alchemesh: installed $DIR/$bin"
done
# The programs read their data, such as the body of `person(...)`, from the folders beside them.
for folder in "$tmp/package"/*/; do
  cp -R "${folder%/}" "$DIR/"
done

"$DIR/alchemesh" --version
case ":$PATH:" in
  *":$DIR:"*) ;;
  *) echo "alchemesh: add $DIR to your PATH, e.g.  export PATH=\"$DIR:\$PATH\"" ;;
esac
