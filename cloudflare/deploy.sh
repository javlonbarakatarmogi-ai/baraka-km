#!/bin/sh
# KM ni Cloudflare'ga joylash (bepul reja).
# Avval bir marta:  wrangler login
#   sh cloudflare/deploy.sh          — birinchi marta: sayt + baza + boshlang'ich ma'lumotlar
#   sh cloudflare/deploy.sh update   — keyingi safar: yangi migratsiyalar, kod va sayt fayllari yangilanadi
# Joylashdan oldin testlar: sh cloudflare/test/run.sh
set -e
cd "$(dirname "$0")"

if [ "${1:-}" != "update" ]; then
  [ -f seed.sql ] || node make-seed.mjs
  wrangler d1 execute baraka-km --remote --yes --file schema.sql
  wrangler d1 execute baraka-km --remote --yes --file seed.sql
fi

# Bazaga yangi ustunlar (migrations/*.sql). Allaqachon qo'llanganlari qayta bajarilmaydi.
# Kod yangi ustunlarga tayanadi, shuning uchun avval migratsiya, keyin kod.
wrangler d1 migrations apply baraka-km --remote

wrangler deploy

[ "${1:-}" != "update" ] && echo "Tayyor. Admin paroli: ../ADMIN_PAROL.txt"
exit 0
