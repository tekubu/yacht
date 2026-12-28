// 電波がなくてもCPU戦などが遊べるように、最後に開いた版を残しておく
const C='yacht-1', F=['./','index.html','config.js','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>{ self.skipWaiting(); e.waitUntil(caches.open(C).then(c=>c.addAll(F))) });
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('yacht-')&&x!==C).map(x=>caches.delete(x)))).then(()=>clients.claim())));
self.addEventListener('fetch',e=>{ const r=e.request; const u=new URL(r.url); if(r.method!=='GET'||u.origin!==location.origin||/\/kyotei\//.test(u.pathname)) return;
  e.respondWith(fetch(r.mode==='navigate'?r.url:r,{cache:'no-cache'}).then(x=>{ if(x.ok){ const y=x.clone(); e.waitUntil(caches.open(C).then(c=>c.put(r,y))) } return x }).catch(()=>caches.match(r,{ignoreSearch:true}))) });
