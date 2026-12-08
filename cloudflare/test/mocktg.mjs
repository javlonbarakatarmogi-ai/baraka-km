// Soxta Telegram API: barcha chaqiruvlarni faylga yozib boradi
import http from 'node:http';
import fs from 'node:fs';
const LOG = process.argv[2];
let mid = 1000;
http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => (b += d));
  req.on('end', () => {
    const method = req.url.split('/').pop();
    let payload = {};
    try { payload = JSON.parse(b || '{}'); } catch {}
    fs.appendFileSync(LOG, JSON.stringify({ method, payload }) + '\n');
    const result = method === 'createForumTopic' ? { message_thread_id: ++mid, name: payload.name }
      : method === 'getFile' ? { file_path: 'photos/x.jpg' }
      : { message_id: ++mid, chat: { id: payload.chat_id } };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, result }));
  });
}).listen(8999, () => console.log('mock tg on 8999'));
