// كشّاف: Worker صغير — رفع وعرض الصور والفيديوهات من Cloudflare R2 (بدون رسوم تحميل) + إرسال الإشعارات
import { send as pushSend } from './webpush.js';
import { send as fcmSend, isApp } from './fcm.js';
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

    // إشعارات: بتجي من قاعدة البيانات (pg_net) مع كلمة سر مشتركة، وفيها اشتراكات المستلم
    if (p === '/api/push') {
      if (req.method !== 'POST') return json({ error: 'method' }, 405);
      if (!env.PUSH_SECRET || !env.VAPID_PRIVATE_JWK) return json({ error: 'not configured' }, 503);
      const sec = req.headers.get('x-push-secret') || '';
      if (sec.length !== env.PUSH_SECRET.length || sec !== env.PUSH_SECRET) return json({ error: 'forbidden' }, 403);
      let j; try { j = await req.json(); } catch (e) { return json({ error: 'json' }, 400); }
      const subs = (Array.isArray(j.subs) ? j.subs : []).slice(0, 10).filter(s => s && /^https:\/\//.test(s.endpoint || '') && s.keys && s.keys.p256dh && s.keys.auth);
      const msg = { title: String(j.title || 'كشّاف').slice(0, 80), body: String(j.body || '').slice(0, 200), url: /^\/[\w#\/?=&.-]*$/.test(j.url || '') ? j.url : '/', tag: String(j.tag || '').slice(0, 60) };
      const payload = JSON.stringify(msg);
      const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
      const gone = [];
      let sent = 0, fcmError;
      await Promise.all(subs.map(async s => {
        if (isApp(s)) { // تطبيق Android
          try { if (await fcmSend(s, msg, env.FCM_SERVICE_ACCOUNT) === 'gone') gone.push(s.endpoint); else sent++; } catch (e) { fcmError = e.message; console.warn(e.message); }
          return;
        }
        try { const r = await pushSend(s, payload, jwk, 'mailto:kontakt@kashafsy.com', { topic: (j.tag || '').replace(/[^\w-]/g, '').slice(0, 32) || undefined });
          if (r.status === 404 || r.status === 410) gone.push(s.endpoint); else if (r.ok) sent++; } catch (e) {}
      }));
      if (gone.length) { try { await fetch(SB + '/rest/v1/rpc/push_gone', { method: 'POST', headers: { apikey: KEY, 'content-type': 'application/json' }, body: JSON.stringify({ sec: env.PUSH_SECRET, eps: gone }) }); } catch (e) {} }
      return json({ sent, gone: gone.length, fcmError });
    }

    if (p.startsWith('/m/') && (req.method === 'GET' || req.method === 'HEAD')) {
      const key = decodeURIComponent(p.slice(3));
      if (!/^[\w-]+\/[\w.]+$/.test(key)) return new Response('not found', { status: 404 });
      // صور وفيديوهات القاصرين: للمسجّلين فقط (التوكن بكوكي kf_s). إذا تعذّر الفحص نعتبره قاصراً (fail closed)
      const ck = /(?:^|;\s*)kf_s=([\w.-]+)/.exec(req.headers.get('cookie') || '');
      const isMinor = await fetch(SB + '/rest/v1/rpc/media_is_minor', { method: 'POST', headers: { apikey: KEY, 'content-type': 'application/json' }, body: JSON.stringify({ k: key }) })
        .then(r => r.ok ? r.json() : true).catch(() => true);
      if (isMinor !== false) {
        const su = ck ? await userOf(new Request(req.url, { headers: { authorization: 'Bearer ' + ck[1] } })) : null;
        if (!su) return new Response('غير متاح', { status: 403, headers: { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' } });
      }
      const obj = await env.MEDIA.get(key, { range: req.headers, onlyIf: req.headers });
      if (!obj) return new Response('not found', { status: 404 });
      const h = new Headers();
      obj.writeHttpMetadata(h);
      if (isMinor !== false) h.set('cache-control', 'private, max-age=300');
      h.set('vary', 'cookie');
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
