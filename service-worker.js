const CACHE='workout-master-shell-v2.1.0';
const SDK='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
const SHELL=['./','./index.html','./css/styles.css','./js/app.js','./js/model.js','./js/storage.js','./js/calculator.js','./js/cloud.js','./js/cloud-config.js','./manifest.json','./icons/icon-192.png','./icons/icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(async cache=>{await cache.addAll(SHELL);await cache.add(new Request(SDK,{mode:'cors'})).catch(()=>{});})));
self.addEventListener('activate',event=>event.waitUntil((async()=>{const keys=await caches.keys();await Promise.all(keys.filter(k=>k.startsWith('workout-master-shell-')&&k!==CACHE).map(k=>caches.delete(k)));await self.clients.claim()})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(url.href===SDK){event.respondWith(caches.open(CACHE).then(async c=>{const cached=await c.match(event.request);if(cached)return cached;const response=await fetch(event.request);if(response.ok)await c.put(event.request,response.clone());return response}));return}
  // Never cache authentication, user profiles, API requests, or remote images.
  if(url.origin!==self.location.origin||!url.href.startsWith(self.registration.scope))return;
  if(event.request.mode==='navigate'){event.respondWith((async()=>{const c=await caches.open(CACHE);return(await c.match(event.request))||(await c.match('./index.html'))||fetch(event.request)})());return}
  if(SHELL.some(path=>new URL(path,self.registration.scope).href===url.href))event.respondWith(caches.open(CACHE).then(async c=>(await c.match(event.request))||fetch(event.request)));
});
