#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build
output=$(mktemp -d "$PWD/build/test.XXXXXXXX")
echo "$output" >build/latest
echo "$output"
ffmpeg -v error -f lavfi -i testsrc2=size=1280x720 -frames:v 1 "$output/fixture.png"
file="${1:-$output/fixture.mov}"
if [[ -z "${1:-}" ]];then
    ffmpeg -v error -f lavfi -i testsrc2=size=1920x804:rate=25 -f lavfi -i anullsrc -frames:v 71 -shortest -c:v libx264 -pix_fmt yuv420p -c:a aac "$file"
fi
swiftc -swift-version 5 -module-cache-path "$PWD/build/Modules" Sources/{Art,Library,Controls,Dock,Review}.swift Tests/Smoke.swift -o build/Smoke
build/Smoke "$output" "$file"
