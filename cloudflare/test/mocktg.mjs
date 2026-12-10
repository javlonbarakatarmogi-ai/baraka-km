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
    // Test kanali: -100555 (muhokama guruhi -100777), bot id 999
    const CHANNELS = {
      '-100555': { id: -100555, type: 'channel', title: 'BARAKA KM', linked_chat_id: -100777 },
      '@baraka_km': { id: -100555, type: 'channel', title: 'BARAKA KM', linked_chat_id: -100777 },
      '-100601': { id: -100601, type: 'channel', title: 'Giyazov Xabibjon buyurtmalar', linked_chat_id: -100701 },
      '-100602': { id: -100602, type: 'channel', title: 'Zoxidov KM' },
      '-100606': { id: -100606, type: 'channel', title: 'Буюртма Шохрух' },
      '-100607': { id: -100607, type: 'channel', title: 'Habib buyurtmalar' },
    };
    const result = method === 'getMe' ? { id: 999, is_bot: true, username: 'test_bot' }
      : method === 'getChat' ? (CHANNELS[String(payload.chat_id)] || null)
      : method === 'getChatMember' ? (payload.user_id === 999 ? { status: 'administrator', can_post_messages: true }
        : { status: payload.user_id === 4004 || (payload.user_id === 5005 && String(payload.chat_id) === '-100777') ? 'left' : 'member' })
      : method === 'exportChatInviteLink' ? `https://t.me/+invite${String(payload.chat_id).replace('-', '')}`
      : method === 'getWebhookInfo' ? { url: '', pending_update_count: 3, last_error_message: 'Webhook was deleted' }
      : method === 'getFile' ? { file_path: 'photos/x.jpg' }
      : { message_id: ++mid, chat: { id: payload.chat_id } };
    if (method === 'getChat' && !result) {
      fs.appendFileSync(LOG, JSON.stringify({ method, payload, result: null }) + '\n');
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ ok: false, description: 'Bad Request: chat not found' }));
    }
    fs.appendFileSync(LOG, JSON.stringify({ method, payload, result }) + '\n');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, result }));
  });
}).listen(8999, () => console.log('mock tg on 8999'));
