// Sayt fayllarini berish (public/ — scripts/embed.mjs orqali kod ichiga joylangan)
import FILES from './static.gen.js';

const bin = new Map();
const bytes = (f) => {
  if (!bin.has(f.etag)) bin.set(f.etag, Uint8Array.from(atob(f.b64), (ch) => ch.charCodeAt(0)));
  return bin.get(f.etag);
};

export function serveStatic(request, pathname) {
  const f = FILES[pathname === '/' ? '/index.html' : pathname];
  if (!f || !['GET', 'HEAD'].includes(request.method)) return null;
  const headers = {
    'Content-Type': f.type,
    ETag: f.etag,
    // HTML/JS/CSS har safar tekshiriladi (yangi versiya darhol ko'rinadi), rasmlar 1 kun saqlanadi
    'Cache-Control': f.b64 ? 'public, max-age=86400' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  };
  if (request.headers.get('if-none-match') === f.etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : (f.b64 ? bytes(f) : f.text), { headers });
}
