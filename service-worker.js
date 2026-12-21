// Retire the old cache-first PTD news worker. Keep COSMOS push and all
// account storage intact. Future requests use the browser's network stack.
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await caches.delete('ptd-v1');
  await self.clients.claim();
})()));
