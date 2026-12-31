'use strict';
// This service worker caches only the public static application shell.
// The encrypted vault remains in the app's existing browser storage.
const APP = "summit";
const VERSION = 'public-cloud-2';
const ROOT = new URL(self.registration.scope);
const PREFIX = APP+'-pwa::'+ROOT.href+'::';
const CACHE = PREFIX+VERSION;
const CORE = ["index.html", "cloud-sync.js?v=public2", "cloud.css?v=public2", "app.js?v=journey2", "extra.js", "vault.js?v=sync1", "style.css?v=journey2", "mountains.png", "pwa.js?v=offline1", "pwa.css?v=offline1", "manifest.webmanifest", "icon-192.png", "icon-512.png"].map(path=>new URL(path,ROOT).href);
const INDEX = new URL('index.html',ROOT).href;
const ASSETS = new Set(CORE);
self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
   const cache=await caches.open(CACHE);
   await cache.addAll(CORE.map(url=>new Request(url,{cache:'reload'})));
   await self.skipWaiting();
 })());
});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
   const old=(await caches.keys()).filter(name=>name.startsWith(PREFIX)&&name!==CACHE);
   await Promise.all(old.map(name=>caches.delete(name)));
   await self.clients.claim();
 })());
});
async function networkFirst(request,key){
 const cache=await caches.open(CACHE);
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),4500);
 try{
   const response=await fetch(request,{cache:'no-cache',signal:controller.signal});
   if(response.ok&&!response.redirected){
     try{await cache.put(key,response.clone())}catch{}
     return response;
   }
   const saved=await cache.match(key);
   return saved||response;
 }catch{
   const saved=await cache.match(key);
   if(saved)return saved;
   return new Response('Offline files are not ready. Connect to the internet and open the app again.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
 }finally{clearTimeout(timer)}
}
self.addEventListener('fetch',event=>{
 const request=event.request;
 if(request.method!=='GET')return;
 const url=new URL(request.url);
 if(url.origin!==ROOT.origin||!url.pathname.startsWith(ROOT.pathname))return;
 // Handle only the app entry point on navigation, including hash routes.
 if(request.mode==='navigate'&&(url.pathname===ROOT.pathname||url.pathname===new URL(INDEX).pathname)){
   event.respondWith(networkFirst(request,INDEX));return;
 }
 // Do not intercept other paths, transactions, external links or other apps.
 if(ASSETS.has(url.href))event.respondWith(networkFirst(request,url.href));
});
async function offlineReady(repair){
 try{
   const cache=await caches.open(CACHE);
   const missing=(await Promise.all(CORE.map(async url=>(await cache.match(url))?null:url))).filter(Boolean);
   if(missing.length&&repair){
     try{await cache.addAll(missing.map(url=>new Request(url,{cache:'reload'})))}catch{return false}
   }else if(missing.length)return false;
   return (await Promise.all(CORE.map(url=>cache.match(url)))).every(Boolean);
 }catch{return false}
}
self.addEventListener('message',event=>{
 if(event.data?.type!=='PWA_STATUS'||!event.ports?.[0])return;
 event.waitUntil(offlineReady(event.data.repair===true).then(ready=>event.ports[0].postMessage({ready,version:VERSION})));
});
