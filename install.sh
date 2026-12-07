#!/usr/bin/env bash
set -euo pipefail

REPO="marcogamer46/anigruv"
REPO_URL="https://github.com/${REPO}.git"
INSTALL_DIR="${HOME}/.local/share/anigruv"
BIN_DIR="${HOME}/.local/bin"
APP_DIR="${HOME}/.local/share/applications"
BIN_PATH="${BIN_DIR}/anigruv"

MODE="auto"
for arg in "$@"; do
  case "$arg" in
    --web) MODE="web" ;;
    --source) MODE="source" ;;
    --desktop) MODE="desktop" ;;
  esac
done

log() { printf "\033[1;33m[AniGruv]\033[0m %s\n" "$*"; }
err() { printf "\033[1;31m[AniGruv Error]\033[0m %s\n" "$*" >&2; exit 1; }

mkdir -p "${BIN_DIR}" "${APP_DIR}"

install_desktop_entry() {
  local exec_cmd="$1"
  cat > "${APP_DIR}/anigruv.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=AniGruv
Comment=Gruvbox Anime GUI
Exec=${exec_cmd}
Terminal=false
Categories=AudioVideo;Video;Player;
EOF
  chmod +x "${APP_DIR}/anigruv.desktop" 2>/dev/null || true
}

try_release_appimage() {
  local api_url="https://api.github.com/repos/${REPO}/releases/latest"
  local release_json
  release_json="$(curl -fsSL "$api_url" 2>/dev/null || true)"
  if [[ -z "$release_json" ]]; then
    return 1
  fi

  local appimage_url
  appimage_url="$(printf '%s' "$release_json" | grep -oE 'https://[^"]+\.AppImage' | head -n 1 || true)"
  if [[ -z "$appimage_url" ]]; then
    return 1
  fi

  log "Downloading latest AniGruv AppImage..."
  curl -fsSL "$appimage_url" -o "${BIN_PATH}"
  chmod +x "${BIN_PATH}"
  install_desktop_entry "${BIN_PATH}"
  log "Installed desktop AppImage to ${BIN_PATH}"
  return 0
}

install_from_source() {
  command -v git >/dev/null 2>&1 || err "git is required. Install git and re-run."
  command -v node >/dev/null 2>&1 || err "Node.js 20+ is required. Install Node.js from https://nodejs.org/ and re-run."
  command -v npm >/dev/null 2>&1 || err "npm is required."

  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    log "Updating existing repository in ${INSTALL_DIR}..."
    git -C "${INSTALL_DIR}" pull --ff-only origin main
  else
    log "Cloning ${REPO_URL} into ${INSTALL_DIR}..."
    rm -rf "${INSTALL_DIR}"
    git clone --depth 1 "${REPO_URL}" "${INSTALL_DIR}"
  fi

  cd "${INSTALL_DIR}"
  log "Installing dependencies and building AniGruv..."
  npm install --no-audit --no-fund
  npm run build

  if [[ "$MODE" != "web" ]] && command -v cargo >/dev/null 2>&1 && pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
    log "Rust & WebKitGTK detected. Building native Linux desktop binary..."
    npx tauri build
    local built_appimage
    built_appimage="$(find "${INSTALL_DIR}/src-tauri/target/release/bundle/appimage" -maxdepth 1 -name '*.AppImage' 2>/dev/null | head -n 1 || true)"
    if [[ -n "$built_appimage" ]]; then
      cp "$built_appimage" "${BIN_PATH}"
      chmod +x "${BIN_PATH}"
      install_desktop_entry "${BIN_PATH}"
      log "Installed native desktop binary to ${BIN_PATH}"
      return 0
    fi
  fi

  log "Creating AniGruv web-app launcher at ${BIN_PATH}..."
  cat > "${BIN_PATH}" <<EOF
#!/usr/bin/env bash
set -euo pipefail
cd "${INSTALL_DIR}"
PORT="\${ANIGRUV_PORT:-3000}"
if ! curl -fsS "http://localhost:\${PORT}/api/catalog?tab=trending" >/dev/null 2>&1; then
  if [[ -x "${INSTALL_DIR}/node_modules/.bin/tsx" ]]; then
    NODE_ENV=production PORT="\${PORT}" nohup "${INSTALL_DIR}/node_modules/.bin/tsx" server.ts > "${INSTALL_DIR}/anigruv.log" 2>&1 &
  else
    NODE_ENV=production PORT="\${PORT}" nohup node server.ts > "${INSTALL_DIR}/anigruv.log" 2>&1 &
  fi
  sleep 1
fi
if command -v xdg-open >/dev/null 2>&1; then
  xdg-open "http://localhost:\${PORT}" >/dev/null 2>&1 &
else
  echo "AniGruv running at http://localhost:\${PORT}"
fi
EOF
  chmod +x "${BIN_PATH}"
  install_desktop_entry "${BIN_PATH}"
  log "Installed AniGruv launcher to ${BIN_PATH}"
}

if [[ "$MODE" == "auto" || "$MODE" == "desktop" ]]; then
  if try_release_appimage; then
    :
  else
    log "No published AppImage release found yet; installing from source..."
    install_from_source
  fi
else
  install_from_source
fi

if [[ ":${PATH}:" != *":${BIN_DIR}:"* ]]; then
  log "Add ${BIN_DIR} to your PATH if 'anigruv' is not found:"
  printf "  export PATH=\"%s:\$PATH\"\n" "${BIN_DIR}"
fi

log "Done! Run 'anigruv' to launch AniGruv."
