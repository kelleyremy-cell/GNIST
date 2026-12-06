import {baseHealth as defaultBaseHealth} from './base-health.mjs';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHash,createPublicKey,verify} from 'node:crypto';
import {readFileSync,chmodSync,mkdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const ROOT=dirname(fileURLToPath(import.meta.url));
const ALPH='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function encode58(bytes){let n=BigInt('0x'+Buffer.from(bytes).toString('hex')),s='';while(n){s=ALPH[Number(n%58n)]+s;n/=58n;}for(const b of bytes){if(b!==0)break;s='1'+s;}return s;}
function decode58(s){if(typeof s!=='string'||s.length<32||s.length>44)throw Error('Invalid wallet');let n=0n;for(const c of s){let i=ALPH.indexOf(c);if(i<0)throw Error('Invalid wallet');n=n*58n+BigInt(i);}let h=n.toString(16);let b=n===0n?Buffer.alloc(0):Buffer.from(h.length%2?'0'+h:h,'hex');b=Buffer.concat([Buffer.alloc(s.match(/^1*/)[0].length),b]);if(b.length!==32||encode58(b)!==s)throw Error('Invalid wallet');return b;}
const digest=s=>createHash('sha256').update(s).digest('hex');
const token=()=>randomBytes(32).toString('hex');
const fail=(status,message)=>Object.assign(Error(message),{status});
const now=()=>Date.now();
function wallet(s){try{decode58(s);return s;}catch{throw fail(400,'Invalid public wallet');}}
function secret(s){return typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)?s:'';}
function cookie(req,name){return (req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1)||'';}
function setCookie(name,value,age){return name+'='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age;}
async function body(req){let s='';for await(const c of req){s+=c.toString();if(Buffer.byteLength(s)>16384)throw fail(413,'Request too large');}try{let v=JSON.parse(s);if(!v||typeof v!=='object'||Array.isArray(v))throw Error();return v;}catch{throw fail(400,'Invalid JSON');}}
export function createStage({dir=join(ROOT,'data'),host='127.0.0.1',port=8787,baseHealth=defaultBaseHealth}={}){
 if(host!=='127.0.0.1')throw Error('Loopback only');
 mkdirSync(dir,{recursive:true,mode:0o700});const path=join(dir,'stage.sqlite');const db=new DatabaseSync(path);chmodSync(path,0o600);
 db.exec("PRAGMA journal_mode=DELETE; PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS challenges(id TEXT PRIMARY KEY,wallet TEXT,msg TEXT,expires INTEGER,invite TEXT); CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY,wallet TEXT,role TEXT,expires INTEGER,used INTEGER DEFAULT 0); CREATE TABLE IF NOT EXISTS members(wallet TEXT PRIMARY KEY,role TEXT,active INTEGER); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,wallet TEXT,expires INTEGER); CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY,title TEXT,creator TEXT); CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,at INTEGER,event TEXT,wallet TEXT);");
 const owner=()=>{try{return wallet(readFileSync(join(dir,'owner-wallet'),'utf8').trim());}catch{return null;}};
 const role=w=>w===owner()?'owner':db.prepare('SELECT role FROM members WHERE wallet=? AND active=1').get(w)?.role||null;
 const invitation=(h,w)=>h?db.prepare('SELECT * FROM invites WHERE hash=? AND wallet=? AND used=0 AND expires>?').get(h,w,now()):null;
 const audit=(event,w)=>db.prepare('INSERT INTO audit(at,event,wallet) VALUES(?,?,?)').run(now(),event,w);
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}};
 let windowStart=now(),count=0;const staticFiles={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8']};
 const server=http.createServer(async(req,res)=>{
  const origin='http://127.0.0.1:'+server.address().port;
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
  try{
   if(req.headers.host!=='127.0.0.1:'+server.address().port)throw fail(403,'Invalid host');
   if(req.method==='POST'){if(req.headers.origin!==origin)throw fail(403,'Invalid origin');if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw fail(415,'JSON required');if(now()-windowStart>=60000){windowStart=now();count=0;}if(++count>120)throw fail(429,'Rate limit');}
   const p=req.url;if(req.method==='GET'&&p==='/health')return send(200,{service:'GNIST',mode:'private-stage',ownerConfigured:!!owner()});
   if(req.method==='GET'&&Object.hasOwn(staticFiles,p)){const [f,t]=staticFiles[p];res.writeHead(200,{'Content-Type':t});return res.end(readFileSync(join(ROOT,f)));}
   if(req.method==='POST'&&p==='/api/challenge'){
    if(!owner())throw fail(503,'Owner enrollment required');
    const b=await body(req),w=wallet(b.wallet),h=secret(b.invite)?digest(b.invite):'';
    if(!role(w)&&!invitation(h,w))throw fail(403,'Invitation required');
    const id=token(),nonce=randomBytes(16).toString('hex'),expiry=now()+300000;
    const msg=['127.0.0.1:'+server.address().port+' wants you to sign in with your Solana account:',w,'','Sign in to private GNIST staging. No transaction or payment.','','URI: '+origin,'Version: 1','Nonce: '+nonce,'Issued At: '+new Date().toISOString(),'Expiration Time: '+new Date(expiry).toISOString()].join('\n');
    db.prepare('DELETE FROM challenges WHERE expires<=?').run(now());db.prepare('INSERT INTO challenges VALUES(?,?,?,?,?)').run(digest(id),w,msg,expiry,h);
    res.setHeader('Set-Cookie',setCookie('gnist_challenge',id,300));return send(200,{message:msg});
   }
   if(req.method==='POST'&&p==='/api/verify'){
    const b=await body(req),id=secret(cookie(req,'gnist_challenge'));
    const c=id&&db.prepare('DELETE FROM challenges WHERE id=? RETURNING *').get(digest(id));if(!c||c.expires<=now())throw fail(401,'Challenge expired or consumed');
    const sig=typeof b.signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(b.signature)?Buffer.from(b.signature,'base64'):Buffer.alloc(0);
    const pub=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),decode58(c.wallet)]),format:'der',type:'spki'});
    if(sig.length!==64||!verify(null,Buffer.from(c.msg),pub,sig))throw fail(401,'Invalid signature');
    const t=token();const r=tx(()=>{if(!owner())throw fail(503,'Owner enrollment required');let r=role(c.wallet);if(!r){const inv=invitation(c.invite,c.wallet);if(!inv||db.prepare('SELECT 1 FROM members WHERE wallet=?').get(c.wallet))throw fail(403,'Invitation invalid or revoked');db.prepare('UPDATE invites SET used=1 WHERE hash=?').run(c.invite);db.prepare('INSERT INTO members VALUES(?,?,1)').run(c.wallet,inv.role);r=inv.role;}db.prepare('DELETE FROM sessions WHERE expires<=?').run(now());db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(t),c.wallet,now()+3600000);audit('login',c.wallet);return r;});
    res.setHeader('Set-Cookie',[setCookie('gnist_challenge','',0),setCookie('gnist_session',t,3600)]);return send(200,{role:r});
   }
   const s=secret(cookie(req,'gnist_session')),session=s&&db.prepare('SELECT * FROM sessions WHERE hash=? AND expires>?').get(digest(s),now());const r=session&&owner()&&role(session.wallet);
   if(!r)throw fail(401,'Sign in required');const w=session.wallet;
   if(req.method==='GET'&&p==='/api/me')return send(200,{wallet:w,role:r});
   if(req.method==='GET'&&p==='/api/base')return send(200,await baseHealth());
   if(req.method==='GET'&&p==='/api/projects')return send(200,{projects:db.prepare('SELECT id,title FROM projects ORDER BY id').all()});
   if(req.method==='POST'&&p==='/api/projects'){if(r==='reviewer')throw fail(403,'Read-only role');const b=await body(req);if(typeof b.title!=='string'||!b.title.trim()||b.title.length>120)throw fail(400,'Invalid title');db.prepare('INSERT INTO projects(title,creator) VALUES(?,?)').run(b.title.trim(),w);audit('project_created',w);return send(201,{ok:true});}
   if(req.method==='POST'&&p==='/api/invite'){if(r!=='owner')throw fail(403,'Owner required');const b=await body(req),target=wallet(b.wallet);if(!['collaborator','reviewer'].includes(b.role)||target===owner()||db.prepare('SELECT 1 FROM members WHERE wallet=?').get(target))throw fail(400,'Invalid role or existing member');const t=token();tx(()=>{db.prepare('UPDATE invites SET used=1 WHERE wallet=?').run(target);db.prepare('INSERT INTO invites VALUES(?,?,?,?,0)').run(digest(t),target,b.role,now()+86400000);audit('invite_created',target);});return send(201,{invite:t,expiresIn:86400});}
   if(req.method==='POST'&&p==='/api/revoke'){if(r!=='owner')throw fail(403,'Owner required');const b=await body(req),target=wallet(b.wallet);if(target===owner())throw fail(400,'Cannot revoke owner');tx(()=>{db.prepare('UPDATE members SET active=0 WHERE wallet=?').run(target);db.prepare('UPDATE invites SET used=1 WHERE wallet=?').run(target);db.prepare('DELETE FROM sessions WHERE wallet=?').run(target);db.prepare('DELETE FROM challenges WHERE wallet=?').run(target);audit('revoked',target);});return send(200,{ok:true});}
   if(req.method==='POST'&&p==='/api/logout'){db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(s));res.setHeader('Set-Cookie',setCookie('gnist_session','',0));return send(200,{ok:true});}
   return send(404,{error:'Not found'});
  }catch(e){if(!e.status)console.error('Request failed:',e.code||'internal');if(!res.headersSent)send(e.status||500,{error:e.status?e.message:'Internal error'});else res.end();}
 });server.requestTimeout=15000;server.headersTimeout=10000;server.on('close',()=>db.close());return {server,db,listen:()=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,()=>resolve(server.address()));})};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){const stage=createStage();await stage.listen();console.log('GNIST private staging: http://127.0.0.1:8787 (owner enrollment required if unset)');}
