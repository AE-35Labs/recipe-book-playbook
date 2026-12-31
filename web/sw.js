const SHELL='recipe-shell-__BUILD__',PRIVATE='recipe-private-v1';
const STATIC=['/','/style.css','/app.js','/manifest.webmanifest','/icon.svg','/icon-192.png','/icon-512.png','/apple-touch-icon.png','/favicon.ico'];
self.addEventListener('install',e=>e.waitUntil(caches.open(SHELL).then(c=>c.addAll(STATIC)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(let k of await caches.keys())if(k.startsWith('recipe-shell-')&&k!==SHELL)await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);if(u.origin!==location.origin||e.request.method!=='GET')return;
 if(u.pathname.startsWith('/api/')){
   if(!/^\/api\/(recipes\/[a-f0-9-]{36}|photos\/[a-f0-9-]{36})$/.test(u.pathname))return;
   e.respondWith((async()=>{const cache=await caches.open(PRIVATE);try{const r=await fetch(e.request);if(r.ok)await cache.put(e.request,r.clone());else if(r.status===401||r.status===403)await caches.delete(PRIVATE);else if(r.status===404)await cache.delete(e.request);return r}catch{const saved=await cache.match(e.request);return saved||new Response(JSON.stringify({error:'Not available offline'}),{status:503,headers:{'Content-Type':'application/json'}})}})());return
 }
 if(e.request.mode==='navigate'){e.respondWith(fetch(e.request,{cache:'no-cache'}).catch(()=>caches.match('/')));return}
 if(STATIC.includes(u.pathname+u.search))e.respondWith(fetch(e.request,{cache:'no-cache'}).then(async r=>{if(r.ok){const cache=await caches.open(SHELL);await cache.put(e.request,r.clone())}return r}).catch(()=>caches.match(e.request)))
});
self.addEventListener('push',e=>{let data={};try{data=e.data.json()}catch{}const route=/^\/recipe\/[a-f0-9-]{36}$/.test(data.url||'')?data.url:'/';e.waitUntil(self.registration.showNotification(data.title||'New recipe added',{body:data.body||'Open Recipe Book to see it.',icon:'/icon-192.png',tag:data.tag||'new-recipe',data:{url:route}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();let target=e.notification.data?.url||'/';if(!/^\/recipe\/[a-f0-9-]{36}$/.test(target))target='/';e.waitUntil((async()=>{const wins=await clients.matchAll({type:'window',includeUncontrolled:true});for(let w of wins){if(new URL(w.url).origin===location.origin){await w.navigate(target);return w.focus()}}return clients.openWindow(target)})())});
