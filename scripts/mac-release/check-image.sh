#!/bin/bash
# check-image.sh <Airdust-arm64.dmg> <version>
#
# Refuses a disk image unless the app in it is signed by us, approved by Apple, has this version, and
# starts. It is started from the image without a window, with made-up data in a folder of its own.
set -euo pipefail
image=$1
version=$2
team=8HFP39249L
port=4597
work=$(mktemp -d /tmp/airdust-check.XXXXXX)
app=$work/image/Airdust.app

refuse() {
  echo "refused: $1" >&2
  exit 1
}

is_mounted() {
  mount | grep -qF "$work/image "
}

clean_up() {
  if [ -f "$work/data/ui.token" ]; then
    curl -s -m 10 -o /dev/null -X POST -H "x-airdust-ui-token: $(cat "$work/data/ui.token")" \
      "http://127.0.0.1:$port/api/shutdown" || true
  fi
  pkill -TERM -f "$work/" || true
  for _ in $(seq 1 20); do
    is_mounted || break
    hdiutil detach -quiet "$work/image" 2>/dev/null || sleep 0.5
  done
  is_mounted || rm -rf "$work"
}
trap clean_up EXIT

spctl --assess --type open --context context:primary-signature "$image" ||
  refuse "macOS would not open the disk image"
mkdir -m 700 "$work/image" "$work/data" "$work/window" "$work/tmp"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/image" "$image"
codesign --verify --deep --strict "$app" || refuse "the signature is broken"
codesign --verify -R "=anchor apple generic and identifier \"dev.stoff.airdust\" and certificate leaf[subject.OU] = \"$team\"" "$app" ||
  refuse "the app is not signed by $team"
spctl --assess --type execute "$app" || refuse "macOS would not open the app"
built=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
[ "$built" = "$version" ] || refuse "the app says it is $built, not $version"

if curl -s -m 1 -o /dev/null "http://127.0.0.1:$port/api/health"; then
  refuse "port $port is in use"
fi
TMPDIR="$work/tmp" AIRDUST_MODE=fake AIRDUST_DATA_DIR="$work/data" AIRDUST_PORT=$port "$app/Contents/MacOS/Airdust" \
  --background --use-mock-keychain "--user-data-dir=$work/window" >"$work/app.log" 2>&1 &
health=
for _ in $(seq 1 150); do
  health=$(curl -fs -m 2 "http://127.0.0.1:$port/api/health") && break
  sleep 0.2
done
if [ -z "$health" ]; then
  tail -20 "$work/app.log" "$work/data/daemon.log" >&2 || true
  refuse "the app was started, but its service did not answer within 30 seconds"
fi
answered=$(plutil -extract version raw -o - - <<<"$health")
[ "$answered" = "$version" ] || refuse "the service says it is $answered, not $version"
echo "Airdust $version is signed, approved and starts"
