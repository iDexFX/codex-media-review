#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

if [[ "${1:-}" == "--local" ]]; then
    identity="-"
else
    # Match the exact public certificate, even when several Apple accounts are present.
    if [[ ! -r .signing-identity ]]; then
        echo 'Select an Apple Development certificate in .signing-identity (see README).' >&2
        exit 1
    fi
    identity=$(<.signing-identity)
    if [[ ! "$identity" =~ ^[0-9A-Fa-f]{40}$ ]]; then
        echo 'Invalid signing identity. Expected a 40-character certificate fingerprint.' >&2
        exit 1
    fi
    if ! /usr/bin/security find-identity -v -p codesigning |
        /usr/bin/awk -v id="$identity" 'toupper($2) == toupper(id) && $3 == "\"Apple" && $4 == "Development:" { found=1 } END { exit !found }'; then
        echo 'The selected Apple Development certificate is unavailable. Check Keychain Access.' >&2
        exit 1
    fi

fi

mkdir -p build
work=$(mktemp -d "$PWD/build/.assemble.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
app="$work/Media Review.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$work/AppIcon.iconset"
export CLANG_MODULE_CACHE_PATH="$PWD/build/Modules"
swiftc -swift-version 5 -module-cache-path "$PWD/build/Modules" -O -whole-module-optimization Sources/*.swift -o "$app/Contents/MacOS/MediaReview"
cp Resources/Info.plist "$app/Contents/"
plutil -lint "$app/Contents/Info.plist"
swift Resources/Icon.swift "$work/AppIcon.iconset"
iconutil -c icns "$work/AppIcon.iconset" -o "$app/Contents/Resources/AppIcon.icns"
/usr/bin/codesign --force --options runtime --timestamp=none --sign "$identity" "$app"
/usr/bin/codesign --verify --strict --verbose=2 "$app"
/usr/bin/ditto "$app" "build/Media Review.app"
/usr/bin/codesign --verify --strict "build/Media Review.app"
