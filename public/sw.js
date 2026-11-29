self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
// Deliberately network-only: never cache customer records or authenticated responses.
self.addEventListener('fetch',()=>{});