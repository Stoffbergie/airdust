#!/bin/bash
# pack-image.sh <Airdust.app> <Airdust-arm64.dmg>
#
# Puts the signed app in a signed disk image and has Apple approve both in one go: what Apple says
# about the image also covers the app in it. Needs APPLE_SIGNING_IDENTITY, APPLE_ID, APPLE_PASSWORD
# and APPLE_TEAM_ID.
set -euo pipefail
app=$1
image=$2
: "${APPLE_SIGNING_IDENTITY:?}" "${APPLE_ID:?}" "${APPLE_PASSWORD:?}" "${APPLE_TEAM_ID:?}"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
contents=$work/contents
unfinished=$work/Airdust-arm64.dmg
mkdir "$contents"
ditto "$app" "$contents/Airdust.app"
ln -s /Applications "$contents/Applications"
hdiutil create -quiet -volname Airdust -srcfolder "$contents" -fs APFS -format ULMO "$unfinished"
codesign --force --timestamp --sign "$APPLE_SIGNING_IDENTITY" "$unfinished"

login=(--apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID")
answer=$(xcrun notarytool submit "$unfinished" "${login[@]}" --wait --output-format json)
if [ "$(plutil -extract status raw -o - - <<<"$answer")" != Accepted ]; then
  echo "refused: Apple did not approve the app" >&2
  xcrun notarytool log "$(plutil -extract id raw -o - - <<<"$answer")" "${login[@]}" >&2
  exit 1
fi
xcrun stapler staple -q "$unfinished"
spctl --assess --type open --context context:primary-signature "$unfinished"
mv -f "$unfinished" "$image"
