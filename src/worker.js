// كشّاف: Worker صغير — رفع وعرض الصور والفيديوهات من Cloudflare R2 (بدون رسوم تحميل)
const SB = 'https://htkpxrcrpvtaklaegjgp.supabase.co';
const KEY = 'sb_publishable_52590jumF112-DpvH1ZnwQ_7QPb9y6L'; // المفتاح العام (publishable) فقط
const MAX = 50 * 1024 * 1024;
const TYPES = { jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', webp:'image/webp', gif:'image/gif', heic:'image/heic',
  mp4:'video/mp4', mov:'video/quicktime', webm:'video/webm' };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function userOf(req) {
  const a = req.headers.get('authorization') || '';
  if (!/^Bearer [\w.-]+$/.test(a)) return null;
  const r = await fetch(SB + '/auth/v1/user', { headers: { apikey: KEY, authorization: a } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? { id: u.id, auth: a } : null;
}
async function isAdmin(u) {
  const r = await fetch(SB + '/rest/v1/rpc/is_admin', { method: 'POST', headers: { apikey: KEY, authorization: u.auth, 'content-type': 'application/json' }, body: '{}' });
  return r.ok && (await r.json()) === true;
}
const rnd = () => [...crypto.getRandomValues(new Uint8Array(9))].map(b => b.toString(36).padStart(2, '0')).join('');

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;

    if (p === '/api/upload') {
      if (req.method !== 'POST') return json({ error: 'method' }, 405);
      const u = await userOf(req); if (!u) return json({ error: 'login' }, 401);
      const ext = (url.searchParams.get('ext') || '').toLowerCase();
      const type = TYPES[ext]; if (!type) return json({ error: 'type' }, 415);
      const len = +req.headers.get('content-length') || 0;
      if (!len || len > MAX) return json({ error: 'size' }, 413);
      const key = u.id + '/' + Date.now().toString(36) + rnd() + '.' + ext;
      await env.MEDIA.put(key, req.body, { httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' }, customMetadata: { owner: u.id } });
      return json({ id: 'r2:' + key });
    }

    if (p === '/api/media') {
      if (req.method !== 'DELETE') return json({ error: 'method' }, 405);
      const u = await userOf(req); if (!u) return json({ error: 'login' }, 401);
      let keys = []; try { keys = ((await req.json()).keys || []).slice(0, 100); } catch (e) {}
      keys = keys.map(k => String(k).replace(/^r2:/, '')).filter(k => /^[\w-]+\/[\w.]+$/.test(k));
      const mine = keys.filter(k => k.startsWith(u.id + '/'));
      const others = keys.filter(k => !k.startsWith(u.id + '/'));
      const del = others.length && (await isAdmin(u)) ? keys : mine;
      if (del.length) await env.MEDIA.delete(del);
      return json({ deleted: del.length });
    }

    if (p.startsWith('/m/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const key = decodeURIComponent(p.slice(3));
      if (!/^[\w-]+\/[\w.]+$/.test(key)) return new Response('not found', { status: 404 });
      const obj = await env.MEDIA.get(key, { range: req.headers, onlyIf: req.headers });
      if (!obj) return new Response('not found', { status: 404 });
      const h = new Headers();
      obj.writeHttpMetadata(h);
      h.set('etag', obj.httpEtag);
      h.set('accept-ranges', 'bytes');
      h.set('x-content-type-options', 'nosniff');
      if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers: h });
      let status = 200;
      if (obj.range && req.headers.get('range')) {
        const off = obj.range.offset || 0, ln = obj.range.length ?? (obj.size - off);
        h.set('content-range', 'bytes ' + off + '-' + (off + ln - 1) + '/' + obj.size);
        h.set('content-length', String(ln)); status = 206;
      } else h.set('content-length', String(obj.size));
      return new Response(req.method === 'HEAD' ? null : obj.body, { status, headers: h });
    }

    return env.ASSETS.fetch(req);
  }
};
