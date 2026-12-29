#!/usr/bin/env bash
# Fetches PlayAgain's PPSSPP source (build script, shim, WebAssembly JIT and
# patches) from playagain.app into core/source/. Each file is kept only if it
# matches core/SHA256SUMS. This repo does not ship them; core/source/ is
# gitignored. Run it again any time: files that already match are left alone.
#
#   bash emulator/psp/core/fetch-source.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BASE="https://playagain.app/cores/ppsspp"
DEST="$HERE/source"
SUMS="$HERE/SHA256SUMS"

sha256() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d' ' -f1
  else
    sha256sum "$1" | cut -d' ' -f1
  fi
}

pinned() {
  awk -v f="$1" '$2 == f { print $1 }' "$SUMS"
}

mkdir -p "$DEST"

while read -r _hash rel; do
  case "$rel" in
    source/*) ;;
    *) continue ;;
  esac
  name="${rel#source/}"
  want="$(pinned "$rel")"
  if [ -f "$HERE/$rel" ] && [ "$(sha256 "$HERE/$rel")" = "$want" ]; then
    continue
  fi

  tmp="$(mktemp)"
  echo "fetching $name"
  curl -fsSL "$BASE/source/$name" -o "$tmp"
  got="$(sha256 "$tmp")"
  if [ "$got" != "$want" ]; then
    rm -f "$tmp"
    echo "error: $name does not match core/SHA256SUMS (got $got)." >&2
    echo "PlayAgain changed its files. Stop here and ask the maintainer; see PPSSPP.txt." >&2
    exit 1
  fi
  chmod 644 "$tmp"
  mv "$tmp" "$HERE/$rel"
done < "$SUMS"

echo "core/source/ matches core/SHA256SUMS."
