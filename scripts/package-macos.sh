#!/usr/bin/env bash
set -euo pipefail

# Native macOS builder for 智选 Alpha (.app + .dmg).
# Usage:
#   bash scripts/package-macos.sh          # builds for current Mac arch (arm64 or x64)
#   bash scripts/package-macos.sh arm64    # Apple Silicon
#   bash scripts/package-macos.sh x64      # Intel Mac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
if [ -z "$NODE_BIN" ] && [ -x "$HOME/.local/bin/node" ]; then
  NODE_BIN="$HOME/.local/bin/node"
fi
if [ -z "$NODE_BIN" ]; then
  echo "[mac-build] ERROR: node not found on PATH" >&2
  exit 1
fi

HOST_ARCH="$(uname -m)"
if [ "$HOST_ARCH" = "arm64" ] || [ "$HOST_ARCH" = "aarch64" ]; then
  DEFAULT_ARCH="arm64"
else
  DEFAULT_ARCH="x64"
fi

ARCH="${1:-${ARCH:-$DEFAULT_ARCH}}"
if [ "$ARCH" != "arm64" ] && [ "$ARCH" != "x64" ]; then
  echo "[mac-build] ERROR: unsupported arch '$ARCH' (expected arm64 or x64)" >&2
  exit 1
fi

read -r APP_NAME APP_VERSION ELECTRON_VERSION <<EOF
$("$NODE_BIN" -e '
const pkg = require(process.argv[1]);
const ver = String((pkg.devDependencies && pkg.devDependencies.electron) || "33.4.11").replace(/^[^0-9]*/, "");
console.log([pkg.name || "zhixuan-alpha", pkg.version || "1.0.0", ver].join(" "));
' "$ROOT/package.json")
EOF

PRODUCT_NAME="智选 Alpha"
BUNDLE_ID="com.zhixuan.alpha"
EXEC_NAME="ZhiXuanAlpha"

CACHE_DIR="$ROOT/.build-cache"
STAGE_DIR="$ROOT/.build-stage/darwin-$ARCH"
DMG_STAGE="$ROOT/.build-stage/dmg-$ARCH"
OUT_APP="$ROOT/dist/${PRODUCT_NAME}.app"
OUT_DMG="$ROOT/dist/ZhiXuanAlpha-macOS-${ARCH}.dmg"
LOCAL_ELECTRON_APP="$ROOT/node_modules/electron/dist/Electron.app"

log() { echo "[mac-build] $*"; }

ensure_electron_app() {
  if [ "$ARCH" = "$DEFAULT_ARCH" ] && [ -d "$LOCAL_ELECTRON_APP" ]; then
    log "reusing local Electron.app ($ARCH)"
    rm -rf "$STAGE_DIR"
    mkdir -p "$STAGE_DIR"
    ditto "$LOCAL_ELECTRON_APP" "$STAGE_DIR/Electron.app"
    return
  fi

  local zip_name="electron-v${ELECTRON_VERSION}-darwin-${ARCH}.zip"
  local zip_path="$CACHE_DIR/$zip_name"
  mkdir -p "$CACHE_DIR"
  if [ ! -f "$zip_path" ] || [ "$(stat -f%z "$zip_path" 2>/dev/null || echo 0)" -lt 50000000 ]; then
    local urls=(
      "https://npmmirror.com/mirrors/electron/${ELECTRON_VERSION}/${zip_name}"
      "https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/${zip_name}"
    )
    local ok=0
    for url in "${urls[@]}"; do
      log "downloading $url"
      rm -f "$zip_path"
      if curl -fL --progress-bar "$url" -o "$zip_path"; then
        ok=1
        break
      fi
      log "mirror failed: $url"
    done
    if [ "$ok" -ne 1 ]; then
      echo "[mac-build] ERROR: failed to download $zip_name" >&2
      exit 1
    fi
  else
    log "using cached $zip_path"
  fi

  rm -rf "$STAGE_DIR"
  mkdir -p "$STAGE_DIR"
  ditto -x -k "$zip_path" "$STAGE_DIR"
}

assemble_app() {
  log "assembling $OUT_APP"
  mkdir -p "$ROOT/dist"
  rm -rf "$OUT_APP"
  ditto "$STAGE_DIR/Electron.app" "$OUT_APP"

  local resources="$OUT_APP/Contents/Resources"
  local app_dir="$resources/app"
  rm -f "$resources/default_app.asar"
  rm -rf "$app_dir"
  mkdir -p "$app_dir/assets"

  "$NODE_BIN" -e '
const fs = require("fs");
const pkg = require(process.argv[1]);
const slim = {
  name: pkg.name,
  productName: pkg.productName,
  version: pkg.version,
  description: pkg.description,
  main: pkg.main,
  private: true
};
fs.writeFileSync(process.argv[2], JSON.stringify(slim, null, 2) + "\n", "utf8");
' "$ROOT/package.json" "$app_dir/package.json"

  ditto "$ROOT/electron" "$app_dir/electron"
  ditto "$ROOT/src" "$app_dir/src"
  for icon in AppIcon.icns AppIcon-256.png AppIcon-1024.png; do
    if [ -f "$ROOT/assets/$icon" ]; then
      cp "$ROOT/assets/$icon" "$app_dir/assets/$icon"
    fi
  done

  if [ -f "$ROOT/assets/AppIcon.icns" ]; then
    cp "$ROOT/assets/AppIcon.icns" "$resources/AppIcon.icns"
    rm -f "$resources/electron.icns"
  fi

  if [ -f "$OUT_APP/Contents/MacOS/Electron" ]; then
    mv "$OUT_APP/Contents/MacOS/Electron" "$OUT_APP/Contents/MacOS/$EXEC_NAME"
  fi

  local plist="$OUT_APP/Contents/Info.plist"
  plutil -replace CFBundleName -string "$PRODUCT_NAME" "$plist"
  plutil -replace CFBundleDisplayName -string "$PRODUCT_NAME" "$plist"
  plutil -replace CFBundleIdentifier -string "$BUNDLE_ID" "$plist"
  plutil -replace CFBundleExecutable -string "$EXEC_NAME" "$plist"
  plutil -replace CFBundleIconFile -string "AppIcon" "$plist"
  plutil -replace CFBundleShortVersionString -string "$APP_VERSION" "$plist"
  plutil -replace CFBundleVersion -string "$APP_VERSION" "$plist"
  plutil -replace LSMinimumSystemVersion -string "12.0" "$plist"
  plutil -replace NSHighResolutionCapable -bool true "$plist"

  # Guardrail verification: ensure zero userData / secret files leaked into bundle.
  for forbidden in settings.json watchlist.json history news nlp-history signal-history; do
    if [ -e "$app_dir/$forbidden" ]; then
      echo "[mac-build] ERROR: forbidden userData path found in bundle: $forbidden" >&2
      exit 1
    fi
  done

  xattr -cr "$OUT_APP" 2>/dev/null || true
  log "ad-hoc codesigning $OUT_APP"
  codesign --force --deep --sign - "$OUT_APP"
  codesign --verify --deep --strict "$OUT_APP"
  log "app ready: $OUT_APP ($(du -sh "$OUT_APP" | awk '{print $1}'))"
}

create_dmg() {
  log "creating $OUT_DMG"
  rm -rf "$DMG_STAGE" "$OUT_DMG"
  mkdir -p "$DMG_STAGE"
  ditto "$OUT_APP" "$DMG_STAGE/${PRODUCT_NAME}.app"
  ln -s /Applications "$DMG_STAGE/Applications"

  hdiutil create \
    -volname "$PRODUCT_NAME" \
    -srcfolder "$DMG_STAGE" \
    -ov \
    -format UDZO \
    "$OUT_DMG" >/dev/null

  rm -rf "$DMG_STAGE"
  log "dmg ready: $OUT_DMG ($(du -sh "$OUT_DMG" | awk '{print $1}'))"
}

ensure_electron_app
assemble_app
create_dmg
log "done! Drag '${PRODUCT_NAME}.app' from $(basename "$OUT_DMG") into /Applications."
