'use strict';
// Install controls and cache readiness only. No planner records or credentials.
(()=>{
 const rows=()=>Array.from(document.querySelectorAll('[data-pwa-status]'));
 const buttons=()=>Array.from(document.querySelectorAll('[data-pwa-install]'));
 const base=new URL('./',location.href);
 const workerURL=new URL('sw.js',base).href;
 let promptEvent=null,registration=null,sequence=0;
 function setStatus(text,ready=false){rows().forEach(el=>{el.textContent=text;el.dataset.ready=ready?'true':'false'})}
 function syncInstall(){const standalone=window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;buttons().forEach(b=>{b.hidden=!promptEvent||standalone})}
 function notifyWorker(worker,repair){
   return new Promise(resolve=>{
     const channel=new MessageChannel();
     const timer=setTimeout(()=>{channel.port1.close();resolve(false)},12000);
     channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data?.ready===true)};
     try{worker.postMessage({type:'PWA_STATUS',repair},[channel.port2])}
     catch{clearTimeout(timer);channel.port1.close();resolve(false)}
   });
 }
 async function checkReady(){
   const token=++sequence;
   const worker=navigator.serviceWorker.controller;
   if(!worker||worker.scriptURL!==workerURL){
     setStatus(navigator.onLine?'Preparing offline files…':'First open online to enable offline use.');
     return;
   }
   const ready=await notifyWorker(worker,navigator.onLine);
   if(token!==sequence)return;
   setStatus(ready?(navigator.onLine?'● Offline ready':'● Offline mode · ready'):(navigator.onLine?'Offline files incomplete — refresh online.':'Offline files incomplete — reconnect.'),ready);
 }
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();promptEvent=e;syncInstall()});
 window.addEventListener('appinstalled',()=>{promptEvent=null;syncInstall()});
 buttons().forEach(b=>b.addEventListener('click',async()=>{
   if(!promptEvent)return;
   const pending=promptEvent;promptEvent=null;syncInstall();
   try{await pending.prompt();await pending.userChoice}catch{}
 }));
 syncInstall();
 if(!('serviceWorker' in navigator)||!window.isSecureContext){setStatus('Offline installation unavailable in this browser.');return}
 navigator.serviceWorker.addEventListener('controllerchange',checkReady);
 window.addEventListener('online',()=>{checkReady();registration?.update().catch(()=>{})});
 window.addEventListener('offline',checkReady);
 navigator.serviceWorker.ready.then(checkReady).catch(()=>{});
 // Existing controller works even when registration cannot contact the network.
 if(navigator.serviceWorker.controller)checkReady();
 navigator.serviceWorker.register(workerURL,{scope:base.href,updateViaCache:'none'}).then(r=>{registration=r;checkReady()}).catch(()=>{if(navigator.serviceWorker.controller)checkReady();else setStatus(navigator.onLine?'Offline setup unavailable — refresh online.':'First open online to enable offline use.')});
})();
