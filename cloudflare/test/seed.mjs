import { randomBytes, pbkdf2Sync } from 'node:crypto';
const h = (p) => { const s = randomBytes(16); return `pbkdf2$20000$${s.toString('hex')}$${pbkdf2Sync(p, s, 20000, 32, 'sha256').toString('hex')}`; };
const q = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const users = [
  [1, 'Admin Bosh', 'admin', null, 'admin'],
  [2, 'Giyazov Xabibjon', 'cm', null, 'giyazov'],
  [3, 'Zoxidov Shoxrux', 'cm', null, 'zoxidov'],
  [4, 'Aliyev Vali', 'seller', 'F1', 'vali'],
  [5, 'Karimova Nodira', 'seller', 'F2', 'nodira'],
];
const out = users.map((u) => `INSERT INTO users (id,name,role,branch,login,pass_hash) VALUES (${u[0]},${q(u[1])},${q(u[2])},${q(u[3])},${q(u[4])},${q(h('parol123'))});`);
out.push(`INSERT INTO categories (id,name,hint,manager_id) VALUES (1,'Televizorlar','Samsung 55" QLED',2),(2,'Smartfonlar','iPhone 15 128GB',3),(3,'Muzlatgichlar',NULL,2);`);
out.push(`UPDATE categories SET parent = 'Maishiy texnika' WHERE id IN (1, 3);`); // 2 — ota kategoriyasiz («Boshqa»)
out.push(`UPDATE users SET phone = '+998 90 293 21 11' WHERE id = 2;`);
console.log(out.join('\n'));
