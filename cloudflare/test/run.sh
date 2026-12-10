#!/bin/sh
# Telegram bot va API testlari — haqiqiy Telegram'siz (soxta Telegram server + mahalliy D1).
#   sh cloudflare/test/run.sh
# Har o'zgarishdan keyin ishga tushiring. Kerak: Node 22+, wrangler (npm i -g wrangler yoki npx).
set -u
T=$(cd "$(dirname "$0")" && pwd)
CF=$(dirname "$T")
R="$T/.run"
WR=${WRANGLER:-wrangler}
command -v "$WR" >/dev/null 2>&1 || WR="npx --yes wrangler@4"

stop() {
  for p in dev mock; do [ -f "$R/$p.pid" ] && kill "$(cat "$R/$p.pid")" 2>/dev/null; done
  pkill -f "workerd" 2>/dev/null
  return 0
}

start() {
  stop; sleep 1
  STATE="$R/state-$(date +%s)"
  mkdir -p "$STATE"
  : > "$R/tg.log"
  node "$T/seed.mjs" > "$R/seed.sql"
  cd "$CF" || exit 1
  $WR d1 execute baraka-km --local --persist-to "$STATE" --file schema.sql >"$R/d1.out" 2>&1 || { echo "schema xatosi"; cat "$R/d1.out"; exit 1; }
  for f in migrations/*.sql; do
    $WR d1 execute baraka-km --local --persist-to "$STATE" --file "$f" >"$R/d1.out" 2>&1 || { echo "migratsiya xatosi: $f"; cat "$R/d1.out"; exit 1; }
  done
  $WR d1 execute baraka-km --local --persist-to "$STATE" --file "$R/seed.sql" >"$R/d1.out" 2>&1 || { echo "seed xatosi"; cat "$R/d1.out"; exit 1; }
  node "$T/mocktg.mjs" "$R/tg.log" > "$R/mock.out" 2>&1 &
  echo $! > "$R/mock.pid"
  $WR dev --local --persist-to "$STATE" --port 8787 --ip 127.0.0.1 \
    --var TG_API_BASE:http://127.0.0.1:8999 --var TG_BOT_TOKEN:testtoken --var TG_WEBHOOK_SECRET:testsecret \
    --var PUBLIC_ORIGIN:https://example.test --test-scheduled \
    > "$R/dev.out" 2>&1 &
  echo $! > "$R/dev.pid"
  i=0
  while [ $i -lt 90 ]; do
    curl -s -o /dev/null http://127.0.0.1:8787/api/me && return 0
    sleep 1; i=$((i + 1))
  done
  echo "wrangler dev ishga tushmadi:"; tail -30 "$R/dev.out"; stop; exit 1
}

mkdir -p "$R"
rm -rf "$R"/state-*
fail=0
echo "=== t_eta"
node "$T/t_eta.mjs" || fail=1
for t in t_base t_new t_health; do
  echo "=== $t"
  start
  node "$T/$t.mjs" || fail=1
done
stop
[ $fail = 0 ] && echo "=== HAMMASI O'TDI" || echo "=== XATOLAR BOR"
exit $fail
