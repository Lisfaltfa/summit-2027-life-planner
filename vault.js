'use strict';
// Local encrypted vault; optional cloud sync sends only encrypted snapshots.
const SUMMIT_VAULT='summit2027-encrypted-v1',SUMMIT_LEGACY='summit2027-v1',SUMMIT_ROUNDS=600000,SUMMIT_TIMEOUT=15*60*1000;
const summitEncoder=new TextEncoder(),summitDecoder=new TextDecoder();
let summitUser='',summitSalt=null,summitRaw=null,summitQueue=Promise.resolve(),summitFailed=false,summitBusy=false,summitLastActive=Date.now(),securityCallback=null;
const bytes64=b=>{let s='';for(let i=0;i<b.length;i+=16384)s+=String.fromCharCode(...b.subarray(i,i+16384));return btoa(s)};
const from64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const normalizeUser=s=>s.trim().toLowerCase();
function isSummitEnvelope(e){return e&&e.format==='summit-2027-vault'&&e.version===1&&e.cipher==='AES-GCM'&&e.kdf==='PBKDF2-SHA256'&&e.iterations===SUMMIT_ROUNDS&&['salt','iv','data'].every(k=>typeof e[k]==='string')}
async function summitDerive(password,salt){const material=await crypto.subtle.importKey('raw',summitEncoder.encode(password),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:SUMMIT_ROUNDS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
function summitSnapshot(){return JSON.stringify({username:summitUser,planner:state})}
async function summitSeal(json,key,salt){const iv=random(12),data=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,summitEncoder.encode(json)));return {format:'summit-2027-vault',version:1,cipher:'AES-GCM',kdf:'PBKDF2-SHA256',iterations:SUMMIT_ROUNDS,salt:bytes64(salt),iv:bytes64(iv),data:bytes64(data)}}
async function summitOpen(env,password){if(!isSummitEnvelope(env))throw Error('Invalid encrypted backup');const salt=from64(env.salt),iv=from64(env.iv);if(salt.length!==16||iv.length!==12)throw Error('Invalid encrypted backup');const key=await summitDerive(password,salt),clear=await crypto.subtle.decrypt({name:'AES-GCM',iv},key,from64(env.data)),payload=JSON.parse(summitDecoder.decode(clear));if(typeof payload.username!=='string'||!payload.username.trim()||!valid(payload.planner))throw Error('Invalid planner');return {key,salt,username:payload.username,planner:payload.planner}}
function summitStore(env,expected){if(localStorage.getItem(SUMMIT_VAULT)!==expected)throw Error('Vault was changed in another tab');const raw=JSON.stringify(env);localStorage.setItem(SUMMIT_VAULT,raw);return raw}
function gateError(msg){$('#gateError').textContent=msg;$('#gateError').hidden=!msg}
function showSummitGate(){const setup=localStorage.getItem(SUMMIT_VAULT)===null;$('.app').hidden=true;$('.app').inert=true;$('#summitGate').hidden=false;$('#gateTitle').textContent=setup?'Create your local account':'Welcome back, explorer';$('#gateIntro').textContent=setup?'Choose a username and password to protect your plans, goals and progress. Existing local records will be encrypted.':'Enter your username and password to unlock your life planner.';$('#gateNote').textContent=setup?'Use at least 12 characters for your password. Keep both credentials safe; there is no password recovery.':'Unlock your encrypted vault. Optional cloud sync is available after login.';$('#gateConfirmLabel').hidden=!setup;$('#gateConfirm').required=setup;$('#gateUser').minLength=setup?3:1;$('#gatePassword').minLength=setup?12:1;$('#gatePassword').autocomplete=setup?'new-password':'current-password';$('#gateSubmit').textContent=setup?'Create account & log in':'Log in';$('#gateForm').hidden=false;$('#gateForm').reset();gateError('');$('#gateUser').focus()}
function unlockSummit(planner,user,key,salt,raw,fromCloud=false){state={...defaults(),...planner};summitUser=user;summitKey=key;summitSalt=salt;summitRaw=raw;summitFailed=false;summitLocking=false;summitLastActive=Date.now();$('#gateForm').reset();$('#summitGate').hidden=true;$('.app').hidden=false;$('.app').inert=false;$('#saveNote').textContent='● Encrypted on this device';render();timerTick();if(!fromCloud)window.CloudSync?.unlocked()}
$('#gateForm').addEventListener('submit',async e=>{e.preventDefault();if(summitBusy)return;summitBusy=true;$('#gateSubmit').disabled=true;gateError('');const username=normalizeUser($('#gateUser').value),password=$('#gatePassword').value,confirmPass=$('#gateConfirm').value;try{const raw=localStorage.getItem(SUMMIT_VAULT);if(raw===null){if(username.length<3||password.length<12||password!==confirmPass){gateError('Use a username of at least 3 characters and matching passwords of at least 12 characters.');return}let planner=defaults();const legacy=localStorage.getItem(SUMMIT_LEGACY);if(legacy!==null){const prev=JSON.parse(legacy);if(!valid(prev))throw Error('Previous records are invalid');planner={...defaults(),...prev}}const salt=random(16),key=await summitDerive(password,salt),env=await summitSeal(JSON.stringify({username,planner}),key,salt),stored=summitStore(env,null);localStorage.removeItem(SUMMIT_LEGACY);unlockSummit(planner,username,key,salt,stored)}else{const v=await summitOpen(JSON.parse(raw),password);if(normalizeUser(v.username)!==username||localStorage.getItem(SUMMIT_VAULT)!==raw)throw Error('Incorrect credentials');unlockSummit(v.planner,v.username,v.key,v.salt,raw)}}catch{gateError(localStorage.getItem(SUMMIT_VAULT)?'Could not log in. Check your username and password.':'Could not create encrypted storage. Previous records have not been deleted.')}finally{summitBusy=false;$('#gateSubmit').disabled=false;$('#gatePassword').value='';$('#gateConfirm').value=''}});
function queueSummitSave(){if(!summitKey||summitLocking)return summitQueue;const snapshot=summitSnapshot(),key=summitKey,salt=summitSalt;$('#saveNote').textContent='Encrypting…';summitQueue=summitQueue.then(async()=>{try{const env=await summitSeal(snapshot,key,salt);summitRaw=summitStore(env,summitRaw);summitFailed=false;$('#saveNote').textContent='● Encrypted on this device';window.CloudSync?.saved()}catch{summitFailed=true;$('#saveNote').textContent='⚠ Not saved — export backup';toast('Encrypted storage could not be saved. Export a backup before closing.')}});return summitQueue}
async function lockSummit(){if(!summitKey||summitLocking||summitBusy)return;summitLocking=true;$('.app').inert=true;await summitQueue;if(summitFailed){summitLocking=false;$('.app').inert=false;toast('Unsaved changes. Export an encrypted backup before closing.');return}window.CloudSync?.locked();for(const el of [$('#dialog'),$('#securityDialog')])if(el.open)el.close();for(const el of [$('#page'),$('#nav'),$('#stats'),$('#modalFields'),$('#securityFields')])el.replaceChildren();$('#sidebarName').textContent='';$('.avatar').textContent='';$('#toast').textContent='';$('#toast').classList.remove('show');$('#importFile').value='';modalSave=null;securityCallback=null;state=defaults();summitUser='';summitKey=null;summitSalt=null;summitRaw=null;summitQueue=Promise.resolve();summitLocking=false;showSummitGate()}
function downloadSummit(data,filename){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function exportSummitBackup(){if(!summitKey||summitBusy)return;summitBusy=true;try{downloadSummit(await summitSeal(summitSnapshot(),summitKey,summitSalt),'summit-2027-encrypted-backup.json');toast('Encrypted backup exported. Keep its password safe.')}catch{toast('Could not encrypt backup.')}finally{summitBusy=false}}
function restoreSummitPlanner(planner){if(!valid(planner))throw Error('Invalid Summit backup.');if(confirm('Replace your current planner with this backup?')){state={...defaults(),...planner};save();render();toast('Backup restored and encrypted!')}}
function openSecurity(title,fields,callback,label){$('#securityTitle').textContent=title;$('#securityFields').innerHTML=fields;$('#securityError').hidden=true;$('#securitySubmit').textContent=label;securityCallback=callback;$('#securityDialog').showModal()}
function closeSecurity(){if(summitBusy)return;$('#securityDialog').close();$('#securityFields').replaceChildren();securityCallback=null}
$('#securityClose').onclick=closeSecurity;$('#securityCancel').onclick=closeSecurity;$('#securityDialog').addEventListener('cancel',e=>{e.preventDefault();closeSecurity()});
$('#securityForm').addEventListener('submit',async e=>{e.preventDefault();if(summitBusy||!securityCallback)return;summitBusy=true;$('#securitySubmit').disabled=true;$('#securityError').hidden=true;try{await securityCallback(Object.fromEntries(new FormData(e.target)));$('#securityDialog').close();$('#securityFields').replaceChildren();securityCallback=null}catch(err){$('#securityError').textContent=err.message||'Unable to complete the request.';$('#securityError').hidden=false}finally{summitBusy=false;$('#securitySubmit').disabled=false}});
function securePass(label,name,minimum=1,auto='current-password'){return '<label class="field">'+label+'<input type="password" name="'+name+'" required minlength="'+minimum+'" maxlength="256" autocomplete="'+auto+'"></label>'}
function changeSummitCredentials(){openSecurity('Change username and password',field('Username','username',summitUser,'text','required minlength="3" maxlength="40" autocomplete="username"')+securePass('Current password','current')+securePass('New password (12+ characters)','next',12,'new-password')+securePass('Confirm new password','confirm',12,'new-password')+'<p class="note">Older backups still need their original password. Cloud devices may need the new vault password after sync. Export a new backup after changing credentials.</p>',async d=>{const user=normalizeUser(d.username);if(user.length<3||d.next.length<12||d.next!==d.confirm)throw Error('Enter a valid username and matching passwords of at least 12 characters.');await summitQueue;if(summitFailed)throw Error('Resolve unsaved changes first.');try{await summitOpen(JSON.parse(summitRaw),d.current)}catch{throw Error('Current password is incorrect.')}const salt=random(16),key=await summitDerive(d.next,salt),raw=summitStore(await summitSeal(JSON.stringify({username:user,planner:state}),key,salt),summitRaw);summitUser=user;summitSalt=salt;summitKey=key;summitRaw=raw;window.CloudSync?.credentialsChanged();toast('Login credentials updated. Export a new encrypted backup.')},'Change credentials')}
function requestSummitBackupPassword(env){openSecurity('Unlock encrypted backup',securePass('Original backup password','password')+'<p class="note">Your current username and password stay the same.</p>',async d=>{let v;try{v=await summitOpen(env,d.password)}catch{throw Error('Incorrect password or damaged backup.')}restoreSummitPlanner(v.planner);await summitQueue},'Unlock backup')}
for(const ev of ['pointerdown','keydown','input','touchstart'])document.addEventListener(ev,()=>{summitLastActive=Date.now()},{passive:true});
setInterval(()=>{if(summitKey&&Date.now()-summitLastActive>=SUMMIT_TIMEOUT)lockSummit()},15000);
window.addEventListener('storage',e=>{if(e.key===SUMMIT_VAULT&&summitKey&&e.newValue!==summitRaw){toast('Vault changed in another tab. Lock and reopen before editing.');lockSummit()}});
try{if(!crypto.subtle)throw Error('Web Crypto unavailable');showSummitGate()}catch{$('#gateIntro').textContent='Encrypted storage is unavailable. Open Summit in a supported modern browser over HTTPS.';$('#gateForm').hidden=true;$('#gateNote').textContent='No existing planner records have been changed.'}

// Adapter: remote ciphertext can only replace the current local vault after decryption,
// validation, save-queue drain, and an unchanged local snapshot check.
window.CloudSync?.init({
 app:'summit',key:()=>summitKey,
 unlocked:()=>!!summitKey&&!summitLocking,
 hasLocal:()=>localStorage.getItem(SUMMIT_VAULT)!==null,
 hasLegacy:()=>localStorage.getItem(SUMMIT_LEGACY)!==null,
 validEnvelope:isSummitEnvelope,
 editing:()=>$('#dialog').open||$('#securityDialog').open||summitBusy||
   !!document.activeElement?.matches('.app input:not([type="checkbox"]),.app textarea,.app select'),
 async local(){
   let pending;do{pending=summitQueue;await pending}while(pending!==summitQueue);
   if(summitFailed)throw Error('Local save failed. Export an encrypted backup before syncing.');
   if(localStorage.getItem(SUMMIT_VAULT)!==summitRaw)throw Error('Vault changed in another tab. Lock and reopen before syncing.');
   return summitRaw;
 },
 async restore(env,expected,password,check){
   let v;
   if(password!==undefined){
     try{v=await summitOpen(env,password)}catch{throw Error('Incorrect cloud vault password or damaged backup.')}
   }else{
     if(!summitKey||bytes64(summitSalt)!==env.salt)throw Error('NEEDS_PASSWORD');
     try{
       const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:from64(env.iv)},summitKey,from64(env.data));
       const payload=JSON.parse(summitDecoder.decode(clear));
       if(typeof payload.username!=='string'||!payload.username.trim()||!valid(payload.planner))throw Error();
       v={key:summitKey,salt:summitSalt,username:payload.username,planner:payload.planner};
     }catch{throw Error('NEEDS_PASSWORD')}
   }
   let pending;do{pending=summitQueue;await pending}while(pending!==summitQueue);
   check();
   if(summitFailed||summitLocking||localStorage.getItem(SUMMIT_VAULT)!==expected||
      summitRaw!==expected||(expected===null&&localStorage.getItem(SUMMIT_LEGACY)!==null))throw Error('CHANGED');
   const raw=summitStore(env,expected);
   unlockSummit(v.planner,v.username,v.key,v.salt,raw,true);
 }
});
