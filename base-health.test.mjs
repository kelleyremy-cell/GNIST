import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createBaseHealth} from './base-health.mjs';
import {createStage,encode58} from './server.mjs';

async function localServer(handler) {
 const server=http.createServer(handler);
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 return {port:server.address().port,close:()=>new Promise(r=>server.close(r))};
}
const healthy=(req,res)=>{assert.equal(req.method,'GET');assert.equal(req.url,'/health');
 res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({status:'ok',private:'DO_NOT_RETURN'}));};
test('BASE adapter health, privacy and failure handling',async t=>{
 const a=await localServer(healthy);
 const b=await localServer((req,res)=>{res.writeHead(302,{Location:'http://127.0.0.1:'+a.port+'/health'});res.end();});
 t.after(async()=>{await a.close();await b.close();});
 const result=await createBaseHealth({controlPort:a.port,memoryPort:b.port})();
 assert.deepEqual(result,{service:'BASE',mode:'read-only health integration',status:'degraded',services:{control:'healthy',memory:'unavailable'}});
 assert.equal(JSON.stringify(result).includes('DO_NOT_RETURN'),false);
 const ok=await createBaseHealth({controlPort:a.port,memoryPort:a.port})();
 assert.equal(ok.status,'healthy');
 assert.throws(()=>createBaseHealth({controlPort:'http://example.invalid'}));
 const disabled=await createBaseHealth()();
 assert.deepEqual(disabled.services,{control:'unavailable',memory:'unavailable'});
 assert.equal(disabled.status,'degraded');
});
test('BASE health is accessible only after valid GNIST sign-in',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'gnist-base-test-'));
 const a=await localServer(healthy);
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const wallet=encode58(publicKey.export({format:'der',type:'spki'}).subarray(-32));
 writeFileSync(join(dir,'owner-wallet'),wallet,{mode:0o600});
 let calls=0;
 const probe=createBaseHealth({controlPort:a.port,memoryPort:a.port});
 const app=createStage({dir,port:0,baseHealth:async()=>{calls++;return probe();}});
 const origin='http://127.0.0.1:'+(await app.listen()).port;
 t.after(async()=>{await new Promise(r=>app.server.close(r));await a.close();rmSync(dir,{recursive:true,force:true});});
 let response=await fetch(origin+'/api/base');
 assert.equal(response.status,401);assert.equal(calls,0);
 const post=(path,body,cookie='')=>fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json',cookie},body:JSON.stringify(body)});
 response=await post('/api/challenge',{wallet});assert.equal(response.status,200);
 const challenge=response.headers.getSetCookie()[0].split(';')[0];
 const {message}=await response.json();
 response=await post('/api/verify',{signature:sign(null,Buffer.from(message),privateKey).toString('base64')},challenge);
 assert.equal(response.status,200);
 const session=response.headers.getSetCookie().find(c=>c.startsWith('gnist_session=')).split(';')[0];
 response=await fetch(origin+'/api/base',{headers:{cookie:session}});
 assert.equal(response.status,200);assert.equal((await response.json()).status,'healthy');assert.equal(calls,1);
 response=await post('/api/base',{},session);assert.equal(response.status,404);assert.equal(calls,1);
});
