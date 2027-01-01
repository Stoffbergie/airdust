# prove.sh <old store>: opens it with the new version, converts it with kills, and compares
cd "$(dirname "$0")"; C=conv.sqlite; for s in "" -wal -shm .before-shorter-messages .before-shorter-messages.tmp; do [ -e "./$C$s" ] && rm -f "./conv.sqlite$s"; done
cp "$1" $C; node --no-warnings open.ts $C; node --no-warnings snap.ts $REPO $C > before.json || exit 1; cp $C unconverted.sqlite
p(){ sqlite3 -readonly $C "select cursor_value from sync_cursors where container_id='shorter_messages_v1'"; }
for ms in 0.9 1.6 2.5 4 7; do node --no-warnings convert.ts $C & k=$!; sleep $ms; kill -9 $k; wait $k 2>/dev/null; echo "killed after $ms s, was at: $(p), copy: $(ls conv.sqlite.before* | tr '\n' ' ')"; done
s=$(date +%s%N); node --no-warnings convert.ts $C; echo "rest took $(( ($(date +%s%N)-s)/1000000 )) ms, now: $(p)"
ls -la $C* | awk '{print $1,$5,$9}'
for ms in 0.5 0.9; do node --no-warnings open.ts $C & k=$!; sleep $ms; kill -9 $k; wait $k 2>/dev/null; echo "killed while giving space back after $ms s, auto_vacuum $(sqlite3 $C 'pragma auto_vacuum')"; done
node --no-warnings open.ts $C; node --no-warnings open.ts $C
sqlite3 $C "pragma integrity_check; pragma auto_vacuum; pragma wal_checkpoint(truncate)"; ls -la $C* | awk '{print $1,$5,$9}'
node --no-warnings snap.ts $REPO $C > after.json; diff before.json after.json && echo "EVERYTHING THE SAME ($(grep -c : after.json) parts)"
