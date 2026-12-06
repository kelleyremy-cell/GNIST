import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createStage,encode58} from './server.mjs';
const key=()=>{const {publicKey,privateKey}=generateKeyPairSync('ed25519');return {wallet:encode58(publicKey.export({format:'der',type:'spki'}).subarray(-32)),privateKey};};
test('GNIST private stage: auth, RBAC, revocation, persistence and HTTP boundary',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'gnist-test-'));const owner=key(),reviewer=key(),outsider=key(),collab=key();
 let app=createStage({dir,port:0});let origin='http://127.0.0.1:'+(await app.listen()).port;
 const close=()=>new Promise(r=>app.server.close(r));t.after(async()=>{if(app.server.listening)await close();rmSync(dir,{recursive:true,force:true});});
 async function req(p,data,cookie='',headers={}){const r=await fetch(origin+p,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{origin,'content-type':'application/json'}),...(cookie?{cookie}:{}),...headers},...(data===undefined?{}:{body:JSON.stringify(data)})});return {status:r.status,body:await r.json(),cookies:r.headers.getSetCookie().map(c=>c.split(';')[0]),headers:r.headers};}
 const challenge=async(k,invite)=>req('/api/challenge',{wallet:k.wallet,invite});
 const verify=async(k,c,signature)=>req('/api/verify',{signature:signature||sign(null,Buffer.from(c.body.message),k.privateKey).toString('base64')},c.cookies[0]);
 const login=async(k,invite)=>{const c=await challenge(k,invite);assert.equal(c.status,200);const r=await verify(k,c);assert.equal(r.status,200);return r.cookies.find(x=>x.startsWith('gnist_session='));};
 await t.test('owner absent fails closed; unauthenticated project access denied',async()=>{assert.equal((await req('/health')).body.ownerConfigured,false);assert.equal((await challenge(owner)).status,503);assert.equal((await req('/api/projects')).status,401);writeFileSync(join(dir,'owner-wallet'),owner.wallet,{mode:0o600});});
 await t.test('host and origin restrictions; unknown wallet denied',async()=>{assert.equal(await new Promise((resolve,reject)=>{http.get(origin+'/health',{headers:{Host:'evil.example'}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject);}),403);assert.equal((await req('/api/challenge',{wallet:owner.wallet},'',{origin:'https://evil.example'})).status,403);assert.equal((await challenge(outsider)).status,403);});
 await t.test('signature verification, nonce replay and expiry',async()=>{let c=await challenge(owner);assert.equal((await verify(outsider,c)).status,401);assert.equal((await verify(owner,c)).status,401);c=await challenge(owner);assert.equal((await verify(owner,c)).status,200);assert.equal((await verify(owner,c)).status,401);c=await challenge(owner);app.db.exec('UPDATE challenges SET expires=0');assert.equal((await verify(owner,c)).status,401);});
 let own,rev,col;
 await t.test('owner creates invitation; wallet binding and expiry',async()=>{own=await login(owner);let i=await req('/api/invite',{wallet:reviewer.wallet,role:'reviewer'},own);assert.equal(i.status,201);assert.equal((await challenge(outsider,i.body.invite)).status,403);app.db.exec('UPDATE invites SET expires=0');assert.equal((await challenge(reviewer,i.body.invite)).status,403);i=await req('/api/invite',{wallet:reviewer.wallet,role:'reviewer'},own);rev=await login(reviewer,i.body.invite);assert.equal(app.db.prepare('SELECT count(*) n FROM invites WHERE used=0 AND wallet=?').get(reviewer.wallet).n,0);});
 await t.test('reviewer cannot write or invite; collaborator can create',async()=>{assert.equal((await req('/api/projects',{title:'Forbidden'},rev)).status,403);assert.equal((await req('/api/invite',{wallet:outsider.wallet,role:'reviewer'},rev)).status,403);const i=await req('/api/invite',{wallet:collab.wallet,role:'collaborator'},own);col=await login(collab,i.body.invite);assert.equal((await req('/api/projects',{title:'Synthetic pilot'},col)).status,201);assert.equal((await req('/api/projects',undefined,rev)).body.projects.length,1);assert.equal((await req('/api/base',undefined,rev)).status,200);});
 await t.test('logout, revocation, and restart persistence',async()=>{assert.equal((await req('/api/logout',{},col)).status,200);assert.equal((await req('/api/me',undefined,col)).status,401);assert.equal((await req('/api/revoke',{wallet:reviewer.wallet},own)).status,200);assert.equal((await req('/api/me',undefined,rev)).status,401);assert.equal((await challenge(reviewer)).status,403);await close();app=createStage({dir,port:0});origin='http://127.0.0.1:'+(await app.listen()).port;assert.equal((await req('/api/projects',undefined,own)).body.projects[0].title,'Synthetic pilot');assert.equal((await challenge(reviewer)).status,403);});
 await t.test('static browser assets and security headers',async()=>{const r=await fetch(origin);assert.equal(r.status,200);assert.match(await r.text(),/GNIST/);assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.equal((await fetch(origin+'/app.js')).status,200);});
});
