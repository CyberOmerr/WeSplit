#!/bin/sh
# WeSplit (macOS and Linux): start the whole site.  Run:  sh start.sh   (or double-click "Start WeSplit (Mac).command")
# It uses Node.js 22.13+ if this computer has it; otherwise it downloads a private copy into this folder (one time, ~45 MB).
cd "$(dirname "$0")" || exit 1
LOCALNODE="$PWD/.runtime/node"

node_ok() { "$1" -e 'const[a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' >/dev/null 2>&1; }

get_node() {
  case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) echo "[wesplit] Unsupported system: $(uname -s)"; return 1 ;; esac
  case "$(uname -m)" in arm64|aarch64) arch=arm64 ;; x86_64|amd64) arch=x64 ;; *) echo "[wesplit] Unsupported processor: $(uname -m)"; return 1 ;; esac
  base="https://nodejs.org/dist/latest-v22.x"
  line=$(curl -fsSL "$base/SHASUMS256.txt" | grep -E " node-v[0-9.]+-$os-$arch\.tar\.gz$" | head -n 1) || return 1
  [ -n "$line" ] || { echo "[wesplit] No Node.js download found for $os-$arch."; return 1; }
  sum=$(echo "$line" | awk '{print $1}'); file=$(echo "$line" | awk '{print $2}')
  tmp=$(mktemp -d) || return 1
  echo "[wesplit] Downloading $file from nodejs.org ..."
  if ! curl -fL --progress-bar -o "$tmp/$file" "$base/$file"; then rm -rf "$tmp"; return 1; fi
  if command -v shasum >/dev/null 2>&1; then got=$(shasum -a 256 "$tmp/$file" | awk '{print $1}'); else got=$(sha256sum "$tmp/$file" | awk '{print $1}'); fi
  if [ "$got" != "$sum" ]; then echo "[wesplit] The download is damaged (checksum mismatch). Please try again."; rm -rf "$tmp"; return 1; fi
  tar -xzf "$tmp/$file" -C "$tmp" || { rm -rf "$tmp"; return 1; }
  mkdir -p "$PWD/.runtime" && rm -rf "$LOCALNODE" && mv "$tmp/${file%.tar.gz}" "$LOCALNODE"
  rm -rf "$tmp"
  echo "[wesplit] Node.js ready: $LOCALNODE"
}

if [ -x "$LOCALNODE/bin/node" ]; then
  PATH="$LOCALNODE/bin:$PATH"
elif command -v node >/dev/null 2>&1 && node_ok node; then
  :
else
  echo "[wesplit] Node.js 22.13 or newer was not found on this computer."
  echo "[wesplit] Downloading a private copy into this folder (one time only, needs internet)..."
  if ! get_node; then
    echo "[wesplit] Could not download Node.js. Check your internet connection and try again,"
    echo "          or install the LTS version from https://nodejs.org and run this again."
    exit 1
  fi
  PATH="$LOCALNODE/bin:$PATH"
fi
export PATH
exec node scripts/launch.js "$@"
