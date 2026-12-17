#!/bin/sh
# Dev Command Center installer — no sudo, no Bun / Node needed (ADR-0002).
#
#   From GitHub Releases:
#     curl -fsSL https://github.com/<owner>/<repo>/releases/latest/download/install.sh | sh
#   From a binary you copied (offline):
#     sh install.sh --file ./devboard-darwin-arm64      # one binary
#     sh install.sh --file ./dist                       # folder with devboard-* + SHA256SUMS
#
# Options:  --file PATH   install from a local binary or folder
#           --version V   install a specific release (default: latest)
#
#   On a second machine, as a runner of the board on your server machine (no board here):
#     sh install.sh --runner --board http://127.0.0.1:4545 --token dvm_... --ssh you@server
#           --runner      install the runner service instead of a board
#           --board URL   the board as this machine reaches it (default with --ssh: http://127.0.0.1:4545)
#           --token T     this machine's token from `devboard machine add <name>` on the server
#           --ssh U@H     the runner keeps an SSH tunnel to the server open (your key / agent, no password)
#           --port N      the board's port on the server (default: the port of --board)
#           --yes         this machine has a board: stop it and become a runner (its database is kept)
#         Run again with just --runner to upgrade: the saved board, token and tunnel are reused.
# Env:      DEVBOARD_BIN_DIR (default ~/.local/bin), DEVBOARD_PORT (preferred port, default 4545),
#           DEVBOARD_RELEASE_URL (default https://github.com/<repo>/releases),
#           DEVBOARD_SERVICE (launchd | systemd | none), DEVBOARD_NO_BROWSER=1
set -eu

REPO="__DEVBOARD_REPO__"
BIN_DIR="${DEVBOARD_BIN_DIR:-$HOME/.local/bin}"
FILE=""
VERSION=""
RUNNER=""
BOARD=""
TOKEN=""
SSH=""
PORT=""
YES=""

say() { printf '%s\n' "$*"; }
die() { printf 'devboard install: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --file) [ $# -ge 2 ] || die "--file needs a path"; FILE="$2"; shift 2 ;;
    --file=*) FILE="${1#--file=}"; shift ;;
    --version) [ $# -ge 2 ] || die "--version needs a value"; VERSION="$2"; shift 2 ;;
    --version=*) VERSION="${1#--version=}"; shift ;;
    --runner) RUNNER=1; shift ;;
    --board) [ $# -ge 2 ] || die "--board needs a URL"; BOARD="$2"; shift 2 ;;
    --board=*) BOARD="${1#--board=}"; shift ;;
    --token) [ $# -ge 2 ] || die "--token needs a value"; TOKEN="$2"; shift 2 ;;
    --token=*) TOKEN="${1#--token=}"; shift ;;
    --ssh) [ $# -ge 2 ] || die "--ssh needs user@host"; SSH="$2"; shift 2 ;;
    --ssh=*) SSH="${1#--ssh=}"; shift ;;
    --port) [ $# -ge 2 ] || die "--port needs a number"; PORT="$2"; shift 2 ;;
    --port=*) PORT="${1#--port=}"; shift ;;
    --yes) YES=1; shift ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done
if [ -z "$RUNNER" ] && [ -n "$BOARD$TOKEN$SSH$PORT$YES" ]; then
  die "--board, --token, --ssh, --port and --yes go with --runner"
fi

# --- pick the binary for this OS + chip ---------------------------------------
case "$(uname -s)" in
  Darwin) OS=darwin ;;
  Linux) OS=linux ;;
  *) die "unsupported OS: $(uname -s) (macOS and Linux only)" ;;
esac
case "$(uname -m)" in
  arm64|aarch64) ARCH=arm64 ;;
  x86_64|amd64) ARCH=x64 ;;
  *) die "unsupported CPU: $(uname -m)" ;;
esac
# An x64 shell under Rosetta still gets the native Apple Silicon binary.
if [ "$OS" = darwin ] && [ "$ARCH" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
  ARCH=arm64
fi
ASSET="devboard-$OS-$ARCH"

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  else die "need sha256sum or shasum to verify the checksum"; fi
}

# verify <binary> <SHA256SUMS> <asset name>
verify() {
  expected="$(awk -v a="$3" '$2 == a || $2 == "*"a { print $1 }' "$2")"
  [ -n "$expected" ] || die "checksum for $3 not found in $2"
  actual="$(sha256 "$1")"
  [ "$expected" = "$actual" ] || die "checksum mismatch for $3 (expected $expected, got $actual)"
  say "checksum ok ($3)"
}

TMP="$(mktemp -d "${TMPDIR:-/tmp}/devboard-install.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT INT TERM

if [ -n "$FILE" ]; then
  if [ -d "$FILE" ]; then
    DIR="$FILE"
    SRC="$DIR/$ASSET"
    [ -f "$SRC" ] || die "$ASSET not found in $DIR"
  else
    [ -f "$FILE" ] || die "file not found: $FILE"
    DIR="$(dirname "$FILE")"
    SRC="$FILE"
    case "$(basename "$SRC")" in
      devboard-*-*) [ "$(basename "$SRC")" = "$ASSET" ] || die "$(basename "$SRC") does not match this machine ($ASSET)" ;;
    esac
  fi
  if [ -f "$DIR/SHA256SUMS" ]; then
    verify "$SRC" "$DIR/SHA256SUMS" "$(basename "$SRC")"
  else
    say "warning: no SHA256SUMS next to $SRC — checksum not verified"
  fi
else
  BASE="${DEVBOARD_RELEASE_URL:-https://github.com/$REPO/releases}"
  case "$BASE" in *__DEVBOARD_REPO__*) die "no release URL set; use --file or DEVBOARD_RELEASE_URL" ;; esac
  if [ -n "$VERSION" ]; then URL="$BASE/download/v$VERSION"; else URL="$BASE/latest/download"; fi
  fetch() {
    if command -v curl >/dev/null 2>&1; then curl -fsSL "$1" -o "$2"
    elif command -v wget >/dev/null 2>&1; then wget -qO "$2" "$1"
    else die "need curl or wget"; fi
  }
  say "downloading $ASSET from $URL"
  fetch "$URL/$ASSET" "$TMP/$ASSET" || die "download failed: $URL/$ASSET"
  fetch "$URL/SHA256SUMS" "$TMP/SHA256SUMS" || die "download failed: $URL/SHA256SUMS"
  verify "$TMP/$ASSET" "$TMP/SHA256SUMS" "$ASSET"
  SRC="$TMP/$ASSET"
fi

# --- install into the user's bin, then let the binary set itself up ----------
mkdir -p "$BIN_DIR"
cp "$SRC" "$BIN_DIR/.devboard.new"
chmod 755 "$BIN_DIR/.devboard.new"
mv -f "$BIN_DIR/.devboard.new" "$BIN_DIR/devboard"
say "installed $BIN_DIR/devboard"

if [ -n "$RUNNER" ]; then
  set --
  [ -z "$BOARD" ] || set -- "$@" --board "$BOARD"
  [ -z "$TOKEN" ] || set -- "$@" --token "$TOKEN"
  [ -z "$SSH" ] || set -- "$@" --ssh "$SSH"
  [ -z "$PORT" ] || set -- "$@" --port "$PORT"
  [ -z "$YES" ] || set -- "$@" --yes
  "$BIN_DIR/devboard" runner setup "$@"
else
  "$BIN_DIR/devboard" setup
fi

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    say ""
    say "$BIN_DIR is not on your PATH. Add it, e.g.:"
    say "  echo 'export PATH=\"$BIN_DIR:\$PATH\"' >> ~/.$(basename "${SHELL:-sh}")rc"
    ;;
esac
