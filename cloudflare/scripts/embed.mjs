// Sayt fayllarini (../public) worker kodi ichiga joylaydi: src/static.gen.js.
// Sabab: Cloudflare «assets» yuklash yo'li ba'zi muhitlarda (proksi orqali) 401 beradi —
// fayllar kod bilan birga yuklansa, alohida yuklash kerak bo'lmaydi.
// wrangler deploy / dev buni o'zi ishga tushiradi (wrangler.jsonc → build).
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUBLIC = join(ROOT, '..', 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));

const files = {};
for (const f of walk(PUBLIC).sort()) {
  const type = TYPES[extname(f).toLowerCase()];
  if (!type) continue;
  const buf = readFileSync(f);
  const text = !/^image\/(png|x-icon)/.test(type);
  files['/' + relative(PUBLIC, f).split('\\').join('/')] = {
    type,
    etag: '"' + createHash('sha256').update(buf).digest('hex').slice(0, 16) + '"',
    ...(text ? { text: buf.toString('utf8') } : { b64: buf.toString('base64') }),
  };
}
writeFileSync(join(ROOT, 'src', 'static.gen.js'),
  '// Avtomatik yaratilgan (scripts/embed.mjs) — qo\'lda o\'zgartirmang.\nexport default ' + JSON.stringify(files) + ';\n');
console.log(`embed: ${Object.keys(files).length} ta fayl`);
