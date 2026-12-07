// Mahalliy km.db dagi xodimlar va kategoriyalardan Cloudflare D1 uchun seed.sql yasaydi.
// Bosh admin uchun yangi parol yaratiladi va ../ADMIN_PAROL.txt fayliga yoziladi.
//   node make-seed.mjs   →  seed.sql
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, pbkdf2Sync, generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const db = new DatabaseSync(here('../km.db'), { readOnly: true });
const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
const password = Array.from(randomBytes(12), (b) => abc[b % abc.length]).join('');
const salt = randomBytes(16);
const ITER = 20000; // worker.js dagi PBKDF2_ITER bilan bir xil
const adminHash = `pbkdf2$${ITER}$${salt.toString('hex')}$${pbkdf2Sync(password, salt, ITER, 32, 'sha256').toString('hex')}`;
const vapid = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });

const lines = [];
// Xodimlar (parolsiz — ularni admin beradi). Admin alohida.
for (const u of db.prepare("SELECT id, name, role, branch, login, active FROM users WHERE role != 'admin' ORDER BY id").all()) {
  lines.push(`INSERT OR IGNORE INTO users (id, name, role, branch, login, active) VALUES (${[u.id, u.name, u.role, u.branch, u.login, u.active].map(q).join(', ')});`);
}
lines.push(`INSERT OR IGNORE INTO users (id, name, role, login, pass_hash) VALUES (100, 'Bosh admin', 'admin', 'admin', ${q(adminHash)});`);
for (const c of db.prepare('SELECT id, name, hint, manager_id FROM categories ORDER BY id').all()) {
  lines.push(`INSERT OR IGNORE INTO categories (id, name, hint, manager_id) VALUES (${[c.id, c.name, c.hint, c.manager_id].map(q).join(', ')});`);
}
lines.push(`INSERT OR IGNORE INTO settings (key, value) VALUES ('vapid', ${q(JSON.stringify(vapid))});`);

writeFileSync(here('./seed.sql'), lines.join('\n') + '\n');
writeFileSync(here('../ADMIN_PAROL.txt'),
  `BARAKA KM — bosh admin (Cloudflare)\nLogin: admin\nParol: ${password}\n\nKirgandan keyin "Xodimlar" bo'limida parolni almashtiring va bu faylni o'chiring.\n`);
console.log(`seed.sql: ${lines.length} qator. Admin paroli ADMIN_PAROL.txt faylida.`);
