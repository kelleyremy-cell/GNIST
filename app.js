'use strict';
const $=id=>document.getElementById(id);
const api=async(path,data)=>{const r=await fetch(path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const v=await r.json();if(!r.ok)throw Error(v.error||'Request failed');return v;};
const status=s=>$('status').textContent=s;
const run=fn=>async()=>{try{await fn();}catch(e){status(e.message);}};
async function refresh(){const me=await api('/api/me');$('login').hidden=true;$('workspace').hidden=false;$('identity').textContent=me.role+' · '+me.wallet;$('owner').hidden=me.role!=='owner';$('create').hidden=me.role==='reviewer';const {projects}=await api('/api/projects');$('projects').replaceChildren(...projects.map(p=>{const li=document.createElement('li');li.textContent=p.title;return li;}));$('base').textContent=JSON.stringify(await api('/api/base'),null,2);status('Authenticated');}
$('signin').onclick=run(async()=>{const p=$('provider').value==='phantom'?window.phantom?.solana:window.solflare;if(!p)throw Error('Wallet extension not detected. Desktop wallet compatibility remains unverified.');const connected=await p.connect();const w=(connected?.publicKey||p.publicKey).toString();const {message}=await api('/api/challenge',{wallet:w,invite:$('invite').value.trim()});const s=await p.signMessage(new TextEncoder().encode(message),'utf8');await api('/api/verify',{signature:btoa(String.fromCharCode(...(s.signature||s)))});$('invite').value='';await refresh();});
$('refresh').onclick=run(refresh);
$('add').onclick=run(async()=>{await api('/api/projects',{title:$('title').value});$('title').value='';await refresh();});
$('make').onclick=run(async()=>{const r=await api('/api/invite',{wallet:$('target').value.trim(),role:$('role').value});$('code').textContent=r.invite;status('Invitation generated locally. Not sent.');});
$('revoke').onclick=run(async()=>{if(confirm('Revoke access for this public address?')){await api('/api/revoke',{wallet:$('target').value.trim()});$('code').textContent='';status('Access revoked');}});
$('logout').onclick=run(async()=>{await api('/api/logout',{});$('code').textContent='';$('workspace').hidden=true;$('login').hidden=false;status('Signed out');});
(async()=>{try{const h=await api('/health');status(h.ownerConfigured?'Ready for private sign-in':'Owner enrollment required; all sign-ins disabled');$('signin').disabled=!h.ownerConfigured;if(h.ownerConfigured)try{await refresh();}catch{}}catch(e){status(e.message);}})();
