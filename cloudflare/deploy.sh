#!/bin/sh
# KM ni Cloudflare'ga joylash (bepul reja).
# Avval bir marta:  wrangler login
#   sh cloudflare/deploy.sh          — birinchi marta: sayt + baza + boshlang'ich ma'lumotlar
#   sh cloudflare/deploy.sh update   — keyingi safar: faqat kod va sayt fayllari yangilanadi
set -e
cd "$(dirname "$0")"

wrangler deploy

if [ "$1" != "update" ]; then
  [ -f seed.sql ] || node make-seed.mjs
  wrangler d1 execute baraka-km --remote --yes --file schema.sql
  wrangler d1 execute baraka-km --remote --yes --file seed.sql
  echo "Tayyor. Admin paroli: ../ADMIN_PAROL.txt"
fi
