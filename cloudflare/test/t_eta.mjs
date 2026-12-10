// «Keladi» muddati: sanaga aylanadi va har kuni qolgan kun kamayadi (sayt, Doska).
import assert from 'node:assert/strict';
import { etaDays, etaInfo, etaText, etaArrival, etaFor } from '../../public/eta.js';

const at = (s) => Date.parse(s.replace(' ', 'T') + '+05:00'); // Toshkent vaqti
let ok = 0;
const t = (name, fn) => { fn(); ok++; console.log('ok -', name); };

t('matndan kun soni', () => {
  assert.equal(etaDays('5 kun'), 5);
  assert.equal(etaDays('10 kun\\'), 10);
  assert.equal(etaDays('2 hafta'), 14);
  assert.equal(etaDays('1 oy'), 30);
  assert.equal(etaDays('3-5 kun'), 3);
  assert.equal(etaDays('ertaga'), 1);
  assert.equal(etaDays('bugun kechga'), 0);
  assert.equal(etaDays('tez orada'), null);
});

const priced = '2026-12-10 12:59:40';
t('o‘sha kuni: 5 kun qoldi, sana 15.12', () => {
  assert.deepEqual(etaInfo('5 kun', priced, at('2026-12-10 18:00:00')), { date: '15.12', left: 5 });
  assert.equal(etaText('5 kun', priced, at('2026-12-10 18:00:00')).text, 'Keladi: 15.12 · 5 kun qoldi');
});
t('ertasiga qisqaradi: 4 kun qoldi (yarim tundan keyin)', () => {
  assert.equal(etaInfo('5 kun', priced, at('2026-12-11 00:05:00')).left, 4);
  assert.equal(etaText('5 kun', priced, at('2026-12-11 09:00:00')).text, 'Keladi: 15.12 · 4 kun qoldi');
});
t('kelish kuni: Bugun keladi', () => {
  assert.equal(etaText('5 kun', priced, at('2026-12-15 10:00:00')).text, 'Bugun keladi (15.12)');
});
t('muddat o‘tsa: Kechikdi (qizil)', () => {
  const e = etaText('5 kun', priced, at('2026-12-17 10:00:00'));
  assert.equal(e.text, 'Kechikdi: 2 kun (15.12 edi)');
  assert.equal(e.late, true);
});
t('oy oxiridan o‘tish: 30.12 + 5 kun = 04.01', () => {
  assert.equal(etaInfo('5 kun', '2026-12-30 23:30:00', at('2026-12-31 01:00:00')).date, '04.01');
});
t('raqamsiz matn o‘zgarmaydi', () => {
  assert.deepEqual(etaText('tez orada', priced, at('2026-12-11 09:00:00')), { text: 'Keladi: tez orada', late: false });
  assert.equal(etaText('5 kun', null).text, 'Keladi: 5 kun');
});
t('sotuvchi/menejer uchun: kelish kuni (vaqtsiz) orqali ham xuddi shunday', () => {
  assert.equal(etaArrival('5 kun', priced), '2026-12-15');
  assert.equal(etaArrival('tez orada', priced), null);
  const now = at('2026-12-11 09:00:00');
  assert.deepEqual(etaFor({ cm_comment: '5 kun', eta_arrive: '2026-12-15' }, now), etaText('5 kun', priced, now));
  assert.deepEqual(etaFor({ cm_comment: '5 kun', priced_at: priced }, now), etaText('5 kun', priced, now));
  assert.equal(etaFor({ cm_comment: '5 kun', eta_arrive: '2026-12-15' }, at('2026-12-17 08:00:00')).text, 'Kechikdi: 2 kun (15.12 edi)');
  assert.equal(etaFor({ cm_comment: null }), null);
});
console.log(`t_eta: ${ok} ok, 0 fail`);
