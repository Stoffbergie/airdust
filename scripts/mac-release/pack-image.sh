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

contents=$(mktemp -d)
trap 'rm -rf "$contents"' EXIT
ditto "$app" "$contents/Airdust.app"
ln -s /Applications "$contents/Applications"
hdiutil create -quiet -ov -volname Airdust -srcfolder "$contents" -fs APFS -format ULMO "$image"
codesign --force --timestamp --sign "$APPLE_SIGNING_IDENTITY" "$image"

login=(--apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID")
answer=$(xcrun notarytool submit "$image" "${login[@]}" --wait --output-format json)
if [ "$(plutil -extract status raw -o - - <<<"$answer")" != Accepted ]; then
  echo "refused: Apple did not approve the app" >&2
  xcrun notarytool log "$(plutil -extract id raw -o - - <<<"$answer")" "${login[@]}" >&2
  exit 1
fi
xcrun stapler staple -q "$image"
xcrun stapler staple -q "$app"
spctl --assess --type open --context context:primary-signature "$image"
