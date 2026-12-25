// إشعارات تطبيق Android عبر Firebase (FCM HTTP v1) بـ WebCrypto بس، بدون مكتبات
// التطبيق بيحفظ اشتراكه بنفس جدول إشعارات المتصفح، بعنوان خاص: APP + معرّف التثبيت (FID)
import { b64u } from './webpush.js';
const APP = 'https://fcm.googleapis.com/kashaf-app/';
const te = new TextEncoder();
export const isApp = s => s.endpoint.startsWith(APP);

let cached = null; // { email, token, exp } رمز الدخول صالح ساعة، فما منطلبه مع كل إشعار
async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.email === sa.client_email && cached.exp > now + 60) return cached.token;
  const part = o => b64u.enc(te.encode(JSON.stringify(o)));
  const head = part({ alg: 'RS256', typ: 'JWT' }) + '.' + part({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const der = b64u.dec(sa.private_key.replace(/-----[^-]+-----|\s/g, ''));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64u.enc(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, te.encode(head)));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: head + '.' + sig }) });
  if (!r.ok) throw new Error('fcm auth ' + r.status);
  const j = await r.json();
  cached = { email: sa.client_email, token: j.access_token, exp: now + (j.expires_in || 3600) };
  return cached.token;
}

/** msg: { title, body, url, tag }. بيرجع 'sent' أو 'gone' (التطبيق انحذف من الهاتف)، وبيرمي خطأ غير هيك. */
export async function send(sub, msg, secret) {
  if (!secret) throw new Error('fcm not configured');
  let sa; try { sa = JSON.parse(secret); } catch (e) { throw new Error('fcm secret is not valid JSON'); }
  const fid = sub.endpoint.slice(APP.length);
  if (!/^[\w:-]{10,300}$/.test(fid)) return 'gone';
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + await accessToken(sa), 'content-type': 'application/json' },
    body: JSON.stringify({ message: { fid, data: msg, android: { priority: 'HIGH', ttl: '86400s' } } }),
  });
  if (r.ok) return 'sent';
  const err = ((await r.json().catch(() => ({}))).error) || {};
  // منحذف الاشتراك بس إذا Firebase قال صراحةً إنه انتهى. 404 لحالها ممكن تكون غلط بالإعداد
  if ((err.details || []).some(d => d.errorCode === 'UNREGISTERED')) return 'gone';
  if (r.status === 401) cached = null;
  throw new Error('fcm ' + r.status + ' ' + (err.status || ''));
}
