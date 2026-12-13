#!/usr/bin/env bash
set -euo pipefail

version=$(bun -p 'require("./package.json").version')
if [[ ! "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  echo "Expected a numeric major.minor.patch version in package.json" >&2
  exit 1
fi
if [[ $# -gt 0 && "$1" != "v$version" ]]; then
  echo "Tag $1 must match package.json version v$version" >&2
  exit 1
fi

mkdir -p dist/release
staging=$(mktemp -d "$PWD/dist/release/.package.XXXXXX")
trap 'rm -rf -- "$staging"' EXIT

for browser in chrome firefox; do
  bun run "build:$browser"
  (
    cd "dist/$browser"
    zip -q -X -MM "$staging/fojik-downloads-$version-$browser.zip" \
      manifest.json popup.{js,html,css} settings.{js,html} background.js THIRD-PARTY-NOTICES.txt icons/icon-{16,32,48,64,128}.png
  )
done

zip -q -X -MM "$staging/fojik-downloads-$version-firefox-source.zip" \
  README.md PRIVACY.md docs/extension-release.md package.json bun.lock tsconfig.json \
  catalog.ts download-{listing,origins,resolution}.ts extension/*.ts extension/popup.{html,css} extension/settings.html \
  extension/package.sh extension/boolbase-LICENSE assets/icon.svg assets/icons/icon-{16,32,48,64,128}.png

for archive in "$staging/"*.zip; do
  unzip -tq "$archive"
done
mv -- "$staging/"*.zip dist/release/
