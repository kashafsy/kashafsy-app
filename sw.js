/* كشّاف: Service Worker — بيخلّي التطبيق يفتح بسرعة وحتى بدون نت */
const CACHE='kashaf-20261224125856';
const SHELL=['/','/manifest.webmanifest','/icon-192.png','/icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request,u=new URL(r.url);
  if(r.method!=='GET'||u.origin!==location.origin||/^\/(m|api|apk)\//.test(u.pathname))return; // Supabase وغيره: مباشرة من النت
  if(r.mode==='navigate'){ // الصفحة نفسها: من النت أولاً لتوصل آخر نسخة، وإذا ما في نت من الذاكرة
    e.respondWith(fetch(r).then(res=>{const cp=res.clone();caches.open(CACHE).then(c=>c.put('/',cp));return res}).catch(()=>caches.match('/')));
    return;
  }
  e.respondWith(caches.match(r).then(hit=>hit||fetch(r).then(res=>{if(res.ok){const cp=res.clone();caches.open(CACHE).then(c=>c.put(r,cp))}return res})));
});

// ===== الإشعارات =====
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{}}catch(x){d={title:'كشّاف',body:e.data?e.data.text():''}}
  e.waitUntil(self.registration.showNotification(d.title||'كشّاف',{body:d.body||'',icon:'/icon-192.png',badge:'/icon-192.png',dir:'auto',lang:'ar',tag:d.tag||undefined,renotify:!!d.tag,data:{url:d.url||'/'}}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  const url=new URL((e.notification.data&&e.notification.data.url)||'/',self.location.origin).href;
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{
    for(const c of cs){if(new URL(c.url).origin===self.location.origin){return c.focus().then(w=>{try{return (w||c).navigate(url)}catch(x){}})}}
    return self.clients.openWindow(url);
  }));
});
