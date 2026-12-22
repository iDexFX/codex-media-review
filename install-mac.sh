#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if pgrep -x MediaReview >/dev/null; then
    echo "Quit Media Review and run the installer again." >&2
    exit 1
fi
command -v swiftc >/dev/null && xcrun --find swiftc >/dev/null || { echo "Install Xcode Command Line Tools first." >&2; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || { echo "Install Node.js 20 or later." >&2; exit 1; }
command -v codex >/dev/null || { echo "Install the Codex CLI first." >&2; exit 1; }
./build.sh --local
app="$HOME/Applications/Media Review.app"
mkdir -p "$HOME/Applications"
ditto "build/Media Review.app" "$app"
codesign --verify --strict "$app"
codex plugin marketplace add "$PWD"
codex plugin add review-link@idexfx-mac
echo "Keep this folder for the local marketplace. Open Media Review once, then restart Codex and start a new chat."
