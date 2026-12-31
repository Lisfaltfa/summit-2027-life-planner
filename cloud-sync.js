'use strict';
// Optional cloud transport. Only authenticated ciphertext snapshots are sent to Supabase.
// The browser vault password never leaves this device. Session tokens are encrypted at rest.
window.CloudSync=(()=>{
 const URL_BASE='https://jiqxtjwpvxzuoqdymuel.supabase.co';
 const PUBLIC_KEY='sb_publishable_kmiUOyNAfOc8Bkho1OnKAw_ro7z-A8q';
 const encoder=new TextEncoder(), decoder=new TextDecoder();
 const b64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(s)};
 const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 let a=null, metaKey, sessionKey, bindingKey, session=null, generation=0, timer, running=null, conflict=null, busy=false, detached=false, warning='', statusText='Cloud sync not connected', statusTone='', dialog;
 const el=id=>document.getElementById(id);
 const local=()=>a.local();
 const current=()=>generation;
 const alive=g=>{if(g!==generation)throw new Error('CANCELLED')};
 const ready=()=>a?.unlocked()&&!detached;
 const pause=()=>a?.editing();
 const getMeta=()=>{try{const m=JSON.parse(localStorage.getItem(metaKey));return m&&typeof m.userId==='string'&&Number.isSafeInteger(m.revision)&&m.revision>=1&&typeof m.hash==='string'?m:null}catch{return null}};
 const bound=()=>localStorage.getItem(bindingKey)||getMeta()?.userId||null;
 const checkBinding=uid=>{const b=bound();if(b&&b!==uid)throw Error('This local vault is linked to a different cloud account. Use its original email or a separate browser profile.');};
 const bind=uid=>{checkBinding(uid);localStorage.setItem(bindingKey,uid)};
 const setMeta=(uid,revision,hash)=>{bind(uid);localStorage.setItem(metaKey,JSON.stringify({userId:uid,revision,hash}))};
 function status(s,t=''){statusText=s;statusTone=t;for(const n of document.querySelectorAll('[data-cloud-status]')){n.textContent=s;n.dataset.tone=t};for(const n of document.querySelectorAll('[data-cloud-open]')){n.textContent=conflict?'Resolve sync conflict':session?'Cloud sync':'Connect cloud'}}
 function errText(e){return e?.message==='CANCELLED'?'':e?.message||'Cloud request failed. Local data is still safe.'}
 function showError(msg){const n=el('cloudError');n.textContent=msg;n.hidden=!msg}
 function envelope(raw){const x=typeof raw==='string'?JSON.parse(raw):raw;if(!a.validEnvelope(x))throw new Error('Cloud copy has an invalid encrypted format. No local data was changed.');return x}
 async function fingerprint(v){const e=envelope(v);return b64(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify([e.format,e.version,e.cipher,e.kdf,e.iterations,e.salt,e.iv,e.data])))))}
 function normalize(row){
   if(!row||row.app!==a.app||row.user_id!==session?.userId||!Number.isSafeInteger(row.revision)||row.revision<1)throw new Error('Invalid server response. No local data was changed.');
   return {...row,envelope:envelope(row.envelope)};
 }
 async function request(path,{method='GET',body,token,prefer}={}){
   if(!navigator.onLine)throw new Error('Offline — changes remain saved on this device.');
   const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),15000);
   const headers={apikey:PUBLIC_KEY,Accept:'application/json'};
   if(body!==undefined)headers['Content-Type']='application/json';
   if(token)headers.Authorization='Bearer '+token;
   if(prefer)headers.Prefer=prefer;
   try{
     let response;
     try{response=await fetch(URL_BASE+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal})}
     catch{throw new Error('Cloud is unreachable. Your local records remain saved; try again when online.')}
     let data=null; try{data=await response.json()}catch{}
     if(!response.ok){const e=new Error(response.status===401?'Cloud sign-in expired or credentials are incorrect.':response.status===403?'Cloud access denied. Check your account and database policies.':response.status===409?'A newer copy exists in the cloud. Sync again.':response.status===429?'Too many requests. Please try again shortly.':'Cloud service returned an error ('+response.status+'). Local data was not deleted.');e.http=response.status;e.code=data?.code;throw e}
     return data;
   }finally{clearTimeout(timeout)}
 }
 function sessionFrom(data){
   if(typeof data?.access_token!=='string'||typeof data?.refresh_token!=='string'||typeof data?.user?.id!=='string')throw new Error('The cloud account could not be signed in.');
   return {access:data.access_token,refresh:data.refresh_token,userId:data.user.id,email:data.user.email||'',expires:Number(data.expires_at||Math.floor(Date.now()/1000)+Number(data.expires_in||3600))*1000};
 }
 async function signIn(email,password){return sessionFrom(await request('/auth/v1/token?grant_type=password',{method:'POST',body:{email:email.trim(),password}}))}
 async function remember(g){
   if(!session||!a.key()||!ready())return;
   const key=a.key(),s=session,iv=crypto.getRandomValues(new Uint8Array(12));
   try{
     const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(sessionKey)},key,encoder.encode(JSON.stringify(s)));
     alive(g);if(a.key()!==key||session!==s||!ready())return;
     localStorage.setItem(sessionKey,JSON.stringify({iv:b64(iv),data:b64(new Uint8Array(cipher))}));
     warning='';
   }catch(e){if(e.message==='CANCELLED')throw e;warning=' Cloud sign-in may need to be repeated after closing.'}
 }
 async function loadSession(g){
   const raw=localStorage.getItem(sessionKey),key=a.key();if(!raw||!key)return;
   try{
     const o=JSON.parse(raw);
     const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(o.iv),additionalData:encoder.encode(sessionKey)},key,unb64(o.data));
     const s=JSON.parse(decoder.decode(clear));alive(g);
     if(typeof s.access!=='string'||typeof s.refresh!=='string'||typeof s.userId!=='string'||!Number.isFinite(s.expires))throw Error();
     checkBinding(s.userId);
     session=s;
   }catch(e){if(e.message==='CANCELLED')throw e;status('Cloud sign-in needed','warn')}
 }
 async function access(g,force=false){
   alive(g);if(!session)throw new Error('Connect your cloud account first.');
   if(!force&&Date.now()<session.expires-60000)return session.access;
   const old=session;
   const refresh=async()=>{
     // If another tab has just rotated the token, use its encrypted current session.
     if(a.key()&&ready()){
       const before=session;
       await loadSession(g);alive(g);
       if(session&&session.userId===old.userId&&session.refresh!==old.refresh&&Date.now()<session.expires-60000)return session.access;
       session=before;
     }
     try{
       const next=sessionFrom(await request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:old.refresh}}));alive(g);
       if(next.userId!==old.userId)throw new Error('Cloud account changed unexpectedly.');
       session=next;await remember(g);return next.access;
     }catch(e){
       if([400,401,403].includes(e.http)&&g===generation){session=null;try{localStorage.removeItem(sessionKey)}catch{};status('Cloud sign-in needed','warn');throw new Error('Cloud sign-in expired. Reconnect with your email and cloud password.')}
       throw e;
     }
   };
   return navigator.locks?.request?navigator.locks.request(sessionKey,refresh):refresh();
 }
 async function authed(path,opts,g){
   let token=await access(g);alive(g);
   try{return await request(path,{...opts,token})}catch(e){if(e.http!==401)throw e;token=await access(g,true);alive(g);return request(path,{...opts,token})}
 }
 function route(extra=''){return '/rest/v1/planner_cloud_vaults?user_id=eq.'+encodeURIComponent(session.userId)+'&app=eq.'+encodeURIComponent(a.app)+extra}
 async function remote(g){
   const rows=await authed(route('&select=user_id,app,revision,envelope,updated_at'),{},g);alive(g);
   if(!Array.isArray(rows)||rows.length>1)throw Error('Invalid cloud response.');
   return rows.length?normalize(rows[0]):null;
 }
 async function push(copy,row,g){
   alive(g);const env=envelope(copy.raw),uid=session.userId;
   if(JSON.stringify(env).length>11000000)throw Error('This vault is too large for cloud sync. Export an encrypted backup and reduce large attachments.');
   let rows;
   try{
     if(row)rows=await authed(route('&revision=eq.'+row.revision),{method:'PATCH',body:{envelope:env,revision:row.revision+1},prefer:'return=representation'},g);
     else rows=await authed('/rest/v1/planner_cloud_vaults',{method:'POST',body:{user_id:uid,app:a.app,revision:1,envelope:env},prefer:'return=representation'},g);
   }catch(e){if(e.http===409)return false;throw e}
   alive(g);
   if(!Array.isArray(rows)||rows.length===0)return false;
   if(rows.length!==1)throw Error('Unexpected cloud response.');
   const saved=normalize(rows[0]),hash=await fingerprint(saved.envelope);alive(g);
   if(hash!==copy.hash||saved.revision!==(row?row.revision+1:1))throw Error('Cloud did not confirm this snapshot.');
   setMeta(uid,saved.revision,hash);conflict=null;status('● Cloud synced'+warning,'ok');
   return true;
 }
 async function getCopy(g){const raw=await local();alive(g);if(!raw)throw Error('Unlock or create your local vault first.');const hash=await fingerprint(raw);alive(g);return {raw,hash}}
 async function conflicts(copy,row,remoteHash,reason){conflict={copy,row,remoteHash,reason,downloadedLocal:false,downloadedRemote:false};status('⚠ Sync needs your choice','warn')}
 async function pull(copy,row,remoteHash,g,password){
   alive(g);
   try{await a.restore(row.envelope,copy.raw,password,()=>alive(g));alive(g)}
   catch(e){if(e.message==='NEEDS_PASSWORD'||e.message==='CHANGED'){await conflicts(copy,row,remoteHash,e.message==='NEEDS_PASSWORD'?'Cloud copy requires its own vault password.':'Local data changed while syncing.');return false}throw e}
   setMeta(session.userId,row.revision,remoteHash);conflict=null;
   await remember(g);status('● Cloud synced'+warning,'ok');return true;
 }
 async function cycle(g){
   const uid=session.userId,m=getMeta();
   checkBinding(uid);bind(uid);
   const copy=await getCopy(g),row=await remote(g);
   const rh=row?await fingerprint(row.envelope):null;alive(g);
   // If a local save arrived while reading the server, re-evaluate; never overwrite it.
   if(await local()!==copy.raw){alive(g);schedule(300);return}
   if(row&&rh===copy.hash){setMeta(uid,row.revision,rh);conflict=null;status('● Cloud synced'+warning,'ok');return}
   if(!row&&!m){if(!await push(copy,null,g))schedule(300);return}
   if(row&&m&&m.revision===row.revision&&m.hash===rh){
     if(!await push(copy,row,g))schedule(300);return
   }
   if(row&&m&&m.hash===copy.hash){
     if(pause()){status('Cloud update waiting — finish current edit','warn');schedule(4000);return}
     await pull(copy,row,rh,g);return
   }
   await conflicts(copy,row,rh,!row?'The saved cloud copy is missing. Choose whether to upload this device.':'This device and the cloud contain different versions. Choose which copy to keep; they will not be merged automatically.');
 }
 function sync(){
   if(!ready()||!session||busy||running||conflict)return running||Promise.resolve();
   if(!navigator.onLine){status('Offline — sync when connected','warn');return Promise.resolve()}
   const g=current();status('Syncing encrypted records…');
   const job=cycle(g).catch(e=>{if(g===current())status(errText(e)||'Cloud sync paused','warn')}).finally(()=>{if(running===job)running=null});
   running=job;return job;
 }
 function schedule(ms=1100){clearTimeout(timer);if(ready()&&session&&!conflict)timer=setTimeout(sync,ms)}
 function unlocked(){
   const g=++generation;detached=false;session=null;conflict=null;warning='';clearTimeout(timer);gateButton();status('Cloud sync not connected');
   loadSession(g).then(()=>{if(g===current()&&session){status(navigator.onLine?'Connecting cloud…':'Offline — sync when connected','warn');schedule(300)}}).catch(()=>{});
 }
 function locked(){++generation;detached=true;session=null;conflict=null;busy=false;clearTimeout(timer);if(dialog?.open)dialog.close();gateButton();status('Cloud sync not connected')}
 function saved(){if(ready()&&session){if(conflict){status('⚠ Sync needs your choice','warn');return}status(navigator.onLine?'Local changes saved — syncing…':'Offline — changes saved locally',navigator.onLine?'':'warn');schedule()}}
 function credentialsChanged(){if(session&&ready()){remember(current()).catch(()=>{});saved()}else{try{localStorage.removeItem(sessionKey)}catch{}}}
 function gateButton(){const n=el('cloudGateRestore');if(n)n.hidden=!!a?.hasLocal()||!!a?.hasLegacy()}
 function download(env,where){const name=a.app+'-'+where+'-encrypted-backup.json',u=window.URL.createObjectURL(new Blob([JSON.stringify(envelope(env),null,2)],{type:'application/json'}));const l=document.createElement('a');l.href=u;l.download=name;l.click();setTimeout(()=>window.URL.revokeObjectURL(u),1500)}
 function show(title,html){el('cloudTitle').textContent=title;el('cloudBody').innerHTML=html;showError('');if(!dialog.open)dialog.showModal()}
 const btn=(id,label,cls='secondary')=>'<button type="button" id="'+id+'" class="'+cls+'">'+label+'</button>';
 function loginForm(restore){
   show(restore?'Open your synced vault':'Connect your cloud account','<p class="cloud-explanation">'+(restore?'Sign in with the same cloud account you used on your other device. Then enter the original local vault password to decrypt its cloud copy.':'Sign in with your own cloud account. Connecting uploads encrypted copies of this vault to the project database. The cloud account is separate from your local vault password; keep both safe. Use your own browser profile on a shared device.')+'</p><form id="cloudLoginForm"><label class="field">Cloud email<input type="email" name="email" required autocomplete="email" autocapitalize="none"></label><label class="field">Cloud password<input type="password" name="password" required autocomplete="current-password" maxlength="256"></label>'+(restore?'<label class="field">Original vault password<input type="password" name="vaultPassword" required autocomplete="off" maxlength="256"></label>':'')+'<div class="cloud-actions"><button type="submit" class="primary">'+(restore?'Restore synced vault':'Connect & sync')+'</button></div></form><div class="cloud-auth-links">'+btn('cloudSignUp','Create cloud account')+btn('cloudForgot','Forgot cloud password?')+btn('cloudVerify','Verify email')+'</div>');
   el('cloudSignUp').onclick=()=>authForm('signup',restore);el('cloudForgot').onclick=()=>authForm('recover',restore);el('cloudVerify').onclick=()=>authForm('verify',restore);
   el('cloudLoginForm').addEventListener('submit',e=>{e.preventDefault();void connect(e.target,restore)});
 }
 const authModes={
   signup:{title:'Create cloud account',intro:'Use your own email and a unique cloud password (12+ characters). The same account works for Summit and Petal Money. Your email is stored by the cloud service; your vault contents remain encrypted. Do not reuse the vault password.',button:'Send verification code'},
   verify:{title:'Verify your email',intro:'Enter your email and the six-digit code from the verification email. After verification, sign in normally.',button:'Verify email'},
   recover:{title:'Forgot cloud password?',intro:'Request a code for your cloud email. This resets only your cloud account password, not the local vault password or encrypted records.',button:'Send recovery code'},
   reset:{title:'Reset cloud password',intro:'Enter the recovery code from your email and a new cloud password. Keep your original vault password: it is still needed to decrypt your data.',button:'Reset password'}
 };
 
 function authForm(mode,restore=null,email=''){
   const m=authModes[mode];
   const code=mode==='verify'||mode==='reset',pass=mode==='signup'||mode==='reset';
   show(m.title,'<p class="cloud-explanation">'+m.intro+'</p><form id="cloudAuthForm"><label class="field">Email<input type="email" name="email" required maxlength="254" autocomplete="email" autocapitalize="none"></label>'+(code?'<label class="field">Email code<input name="code" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocomplete="one-time-code"></label>':'')+(pass?'<label class="field">New cloud password<input type="password" name="password" minlength="12" maxlength="72" required autocomplete="new-password"></label><label class="field">Confirm cloud password<input type="password" name="confirmPassword" minlength="12" maxlength="72" required autocomplete="new-password"></label>':'')+'<div class="cloud-actions"><button class="primary" type="submit">'+m.button+'</button></div></form><div class="cloud-auth-links">'+(mode==='verify'?btn('cloudResend','Resend verification code'):'')+(mode==='reset'?btn('cloudRestart','Request a new code'):'')+btn('cloudAuthBack','Back')+'</div>');
   const form=el('cloudAuthForm');form.elements.email.value=email;
   form.addEventListener('submit',e=>{e.preventDefault();void authSubmit(mode,form,restore)});
   el('cloudAuthBack').onclick=()=>{if(restore===null)authHelp();else loginForm(restore)};
   if(mode==='reset')el('cloudRestart').onclick=()=>authForm('recover',restore,form.elements.email.value);
   if(mode==='verify')el('cloudResend').onclick=()=>void resend(form.elements.email.value,restore);
 }
 function authHelp(){
   show('Cloud account','<p class="cloud-explanation">One cloud account works in both apps. Sign up or recover your cloud password here. To connect existing records, unlock the local vault first. To restore on a new device, use Open synced vault.</p><div class="cloud-actions">'+btn('cloudHelpSignup','Sign up','primary')+btn('cloudHelpVerify','Verify email')+btn('cloudHelpRecover','Forgot password?')+'</div>');
   el('cloudHelpSignup').onclick=()=>authForm('signup');el('cloudHelpVerify').onclick=()=>authForm('verify');el('cloudHelpRecover').onclick=()=>authForm('recover');
 }
 function validNewPassword(p,c){if(typeof p!=='string'||p.length<12||encoder.encode(p).length>72||p!==c)throw Error('Use matching cloud passwords of at least 12 characters and at most 72 UTF-8 bytes.')}
 async function authAction(mode,email,{password,confirmPassword,code}={},g=current()){
   email=email.trim();if(!email||email.length>254)throw Error('Enter your email address.');
   if(mode==='signup'){
     validNewPassword(password,confirmPassword);
     const r=await request('/auth/v1/signup',{method:'POST',body:{email,password}});alive(g);
     if(r?.access_token||r?.session?.access_token)throw Error('Email verification is not enabled on the server. Contact the app owner before using cloud sync.');
     return 'verify';
   }
   if(mode==='recover'){await request('/auth/v1/recover',{method:'POST',body:{email}});alive(g);return 'reset'}
   if(!/^\d{6}$/.test(code||''))throw Error('Enter the six-digit email code.');
   if(mode==='reset')validNewPassword(password,confirmPassword);
   const result=await request('/auth/v1/verify',{method:'POST',body:{email,token:code,type:mode==='reset'?'recovery':'email'}});alive(g);
   const recovery=sessionFrom(result);
   if(recovery.email&&recovery.email.toLowerCase()!==email.toLowerCase())throw Error('The verified account does not match this email.');
   if(mode==='reset'){
     await request('/auth/v1/user',{method:'PUT',token:recovery.access,body:{password}});alive(g);
     // Revoke recovery session and other sessions after password change where possible.
     try{await request('/auth/v1/logout?scope=global',{method:'POST',token:recovery.access})}catch{}
     alive(g);
     if(session?.userId===recovery.userId){session=null;conflict=null;clearTimeout(timer);try{localStorage.removeItem(sessionKey)}catch{};status('Cloud password changed — reconnect','warn')}
     return 'resetDone';
   }
   // Verification is not permission to upload a vault. Do not retain its session.
   try{await request('/auth/v1/logout?scope=local',{method:'POST',token:recovery.access})}catch{}
   alive(g);return 'verified';
 }
 function authDone(message,restore){
   show('Cloud account','<p class="cloud-explanation" id="cloudAuthResult"></p><div class="cloud-actions">'+btn('cloudAuthContinue',restore!==null?'Continue to cloud login':'Done','primary')+'</div>');
   el('cloudAuthResult').textContent=message;
   el('cloudAuthContinue').onclick=()=>{if(restore===null)dialog.close();else loginForm(restore)};
 }
 async function authSubmit(mode,form,restore){
   if(busy||running){showError('Wait for the current sync to finish.');return}
   const g=current(),email=form.elements.email.value.trim(),password=form.elements.password?.value,confirmPassword=form.elements.confirmPassword?.value,code=form.elements.code?.value;
   busy=true;toggleControls(true);showError('');
   try{
     const result=await authAction(mode,email,{password,confirmPassword,code},g);alive(g);
     if(result==='verify'||result==='reset'){
       authForm(result,restore,email);
       showError('If this address is eligible, a code will arrive by email. Check spam. Wait before requesting another code.');
     }else authDone(result==='verified'?'Email verified. Sign in with your own cloud account when ready.':'Cloud password updated. Sign in with the new cloud password. Your original vault password has not changed.',restore);
   }catch(e){if(g===current())showError(e.http===400||e.http===422?'Request could not be completed. Check your email, password, or code. If delivery failed, contact the app owner.':errText(e))}
   finally{
     if(form.elements.password)form.elements.password.value='';if(form.elements.confirmPassword)form.elements.confirmPassword.value='';if(form.elements.code)form.elements.code.value='';
     if(g===current()){busy=false;toggleControls(false)}
   }
 }
 async function resend(email,restore){
   if(busy||running)return;email=email.trim();if(!email){showError('Enter your email first.');return}
   busy=true;toggleControls(true);const g=current();
   try{await request('/auth/v1/resend',{method:'POST',body:{type:'signup',email}});alive(g);authForm('verify',restore,email);showError('If verification is pending, a new code will arrive.')}
   catch(e){if(g===current())showError(errText(e))}
   finally{if(g===current()){busy=false;toggleControls(false)}}
 }
 function toggleControls(disabled){for(const n of dialog.querySelectorAll('button,input'))n.disabled=disabled}
 async function connect(form,restore){
   if(busy)return;
   busy=true;toggleControls(true);showError('');
   const g=current();
   // Read named fields directly, because disabled fields are omitted by FormData.
   const email=form.elements.email.value,password=form.elements.password.value,vaultPassword=restore?form.elements.vaultPassword.value:undefined;
   try{
     if(restore&&(a.hasLocal()||a.hasLegacy()))throw Error('Existing local records detected. Unlock them first and connect from inside the app.');
     const next=await signIn(email,password);alive(g);
     checkBinding(next.userId);
     session=next;detached=false;
     if(restore){
       const row=await remote(g);if(!row)throw Error('No synced vault found yet. First connect this account on the device with your existing records.');
       const hash=await fingerprint(row.envelope);alive(g);
       await a.restore(row.envelope,null,vaultPassword,()=>alive(g));alive(g);
       setMeta(session.userId,row.revision,hash);await remember(g);gateButton();status('● Cloud synced'+warning,'ok');
     }else{if(!ready())throw Error('Unlock your vault first.');if(!bound()&&!confirm('Connect this vault to '+(next.email||email)+' and upload its encrypted copy? Use your own account.')){session=null;throw Error('Cloud connection cancelled.')}bind(next.userId);await remember(g)}
     dialog.close();busy=false;toggleControls(false);await sync();
     if(conflict&&g===current())open();
   }catch(e){if(g===current()){if(restore&&!a.unlocked())session=null;showError(errText(e));status(session?'Cloud connected — sync pending':'Cloud sign-in needed','warn')}}
   finally{if(g===current()){busy=false;if(form.isConnected)toggleControls(false);if(form.elements.password)form.elements.password.value='';if(restore&&form.elements.vaultPassword)form.elements.vaultPassword.value=''}}
 }
 function account(){
   show('Cloud sync','<p class="cloud-explanation">Signed in as <span class="cloud-account" id="cloudAccount"></span></p><p id="cloudDetail" class="cloud-explanation"></p><p class="cloud-explanation">Encrypted changes sync when this app is unlocked and online. Keep your vault password and encrypted backups safe.</p><div class="cloud-actions">'+btn('cloudDisconnect','Disconnect')+btn('cloudRun','Sync now','primary')+'</div>');
   el('cloudAccount').textContent=session.email||'Cloud account';el('cloudDetail').textContent=statusText;
   el('cloudRun').onclick=async()=>{if(busy)return;el('cloudRun').disabled=true;await sync();if(conflict)open();else if(el('cloudDetail')){el('cloudDetail').textContent=statusText;el('cloudRun').disabled=false}};
   el('cloudDisconnect').onclick=()=>{if(running||busy){showError('Please wait for the current sync to finish.');return}if(!confirm('Disconnect this browser from cloud sync? Local encrypted data will remain.'))return;++generation;session=null;conflict=null;clearTimeout(timer);try{localStorage.removeItem(sessionKey)}catch{};status('Cloud sync disconnected');dialog.close()};
 }
 function conflictView(){
   const c=conflict;
   show('Choose a copy to keep','<p class="cloud-warn" id="cloudConflictReason"></p><p class="cloud-explanation">Download the encrypted copy that would be replaced before making a choice. You can import it later with its original vault password.</p><div class="cloud-actions">'+btn('cloudSaveLocal','Download device backup')+(c.row?btn('cloudSaveRemote','Download cloud backup'):'')+'</div>'+(c.row?'<label class="field">Cloud vault password (required if different)<input id="cloudRestorePassword" type="password" maxlength="256" autocomplete="off"></label>':'')+'<div class="cloud-actions">'+btn('cloudRecheck','Recheck')+btn('cloudKeep','Keep this device','primary')+(c.row?btn('cloudUse','Use cloud copy','primary'):'')+'</div>');
   el('cloudConflictReason').textContent=c.reason;
   el('cloudKeep').disabled=!!c.row&&!c.downloadedRemote;
   if(c.row)el('cloudUse').disabled=!c.downloadedLocal;
   el('cloudSaveLocal').onclick=()=>{download(c.copy.raw,'device');c.downloadedLocal=true;if(el('cloudUse'))el('cloudUse').disabled=false};
   if(c.row)el('cloudSaveRemote').onclick=()=>{download(c.row.envelope,'cloud');c.downloadedRemote=true;el('cloudKeep').disabled=false};
   el('cloudRecheck').onclick=async()=>{conflict=null;dialog.close();await sync();if(conflict)open()};
   el('cloudKeep').onclick=()=>resolveConflict(c,'local');
   if(c.row)el('cloudUse').onclick=()=>resolveConflict(c,'remote',el('cloudRestorePassword').value||undefined);
 }
 async function resolveConflict(c,choice,password){
   if(busy||running||conflict!==c)return;
   if(choice==='local'&&c.row&&!c.downloadedRemote||choice==='remote'&&!c.downloadedLocal)return;
   if(!confirm(choice==='local'?'Replace the cloud copy with this device’s encrypted records?':'Replace the local copy with the encrypted cloud records?'))return;
   busy=true;toggleControls(true);showError('');const g=current();
   try{
     const copy=await getCopy(g),row=await remote(g),rh=row?await fingerprint(row.envelope):null;alive(g);
     if(copy.hash!==c.copy.hash||rh!==c.remoteHash||row?.revision!==c.row?.revision){conflict=null;dialog.close();busy=false;await sync();if(conflict)open();return}
     let ok=choice==='local'?await push(copy,row,g):await pull(copy,row,rh,g,password);
     if(ok){dialog.close();schedule(300)}
     else if(conflict&&conflict!==c){conflictView();showError('Enter the original password of the cloud vault, or recheck if local data changed.')}
     else{conflict=null;dialog.close();busy=false;await sync();if(conflict)open()}
   }catch(e){if(g===current())showError(errText(e))}
   finally{if(g===current()){busy=false;toggleControls(false);if(conflict&&el('cloudKeep'))el('cloudKeep').disabled=!!conflict.row&&!conflict.downloadedRemote;if(conflict&&el('cloudUse'))el('cloudUse').disabled=!conflict.downloadedLocal;if(el('cloudRestorePassword'))el('cloudRestorePassword').value=''}}
 }
 function open(restore=false){
   if(busy)return;
   if(restore){if(a.hasLocal()||a.hasLegacy()){alert('Local records already exist. Unlock them first, then connect cloud from inside the app.');return}loginForm(true);return}
   if(!ready())return;
   if(conflict)conflictView();else if(session)account();else loginForm(false);
 }
 function init(adapter){
   a=adapter;metaKey=a.app+'-cloud-sync-meta-v1';sessionKey=a.app+'-cloud-session-encrypted-v1';bindingKey=a.app+'-cloud-owner-v1';
   dialog=document.createElement('dialog');dialog.id='cloudDialog';dialog.innerHTML='<div class="modal-head"><h2 id="cloudTitle">Cloud sync</h2><button type="button" class="secondary" id="cloudClose" aria-label="Close cloud sync">×</button></div><div id="cloudBody"></div><p id="cloudError" class="cloud-error" role="alert" hidden></p>';document.body.append(dialog);
   el('cloudClose').onclick=()=>{if(!busy)dialog.close()};
   dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
   dialog.addEventListener('close',()=>{if(!dialog.open){el('cloudBody').replaceChildren();showError('')}});
   document.querySelectorAll('[data-cloud-open]').forEach(n=>n.onclick=()=>open());
   el('cloudGateRestore').onclick=()=>open(true);el('cloudGateHelp').onclick=()=>authHelp();gateButton();status('Cloud sync not connected');
   addEventListener('online',()=>schedule(100));
   addEventListener('offline',()=>{if(session&&ready())status('Offline — changes saved locally','warn')});
   addEventListener('focus',()=>schedule(300));
   document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')schedule(300)});
   setInterval(()=>{if(ready()&&session&&!conflict&&!running&&!busy)sync()},15000);
 }
 return {init,unlocked,locked,saved,credentialsChanged};
})();
