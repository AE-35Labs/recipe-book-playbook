import {createWriteStream} from 'node:fs';
import {mkdir,readFile,unlink,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {Transform,Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createInterface} from 'node:readline/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// No credentials in command line, shell logs, archive or repository.
const rl=createInterface({input:process.stdin,output:process.stdout,terminal:false});
const cfg=JSON.parse(await rl.question(''));rl.close();
const origin=new URL(cfg.url);
const trusted=new URL(process.env.RECIPE_SITE_ORIGIN||'invalid:');
if(origin.protocol!=='https:'||origin.username||origin.password||origin.port||origin.pathname!=='/'||origin.search||origin.hash||origin.href!==trusted.href||!origin.hostname.includes('.')||/^\d+\.\d+\.\d+\.\d+$/.test(origin.hostname)||/(^|\.)(localhost|local|internal|home|lan|test|invalid|example|onion)$/.test(origin.hostname))throw Error('Set RECIPE_SITE_ORIGIN to the exact verified HTTPS deployment origin');

const folder=cfg.outputDir;
if(typeof folder!=='string'||!isAbsolute(folder))throw Error('Absolute private output directory required');
await mkdir(folder,{recursive:true,mode:0o700});
const ts=new Date().toISOString().replace(/[:.]/g,'-');
const file=join(folder,'Recipe-Book-'+ts+'.zip');
const headers={'Accept':'application/zip','User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'};
if(cfg.service&&origin.hostname.endsWith('.chatgpt.site'))headers['OAI-Sites-Authorization']='Bearer '+cfg.service.replace(/^Bearer\s+/,'');
const request=(path,options={})=>fetch(origin.origin+path,{...options,redirect:'error',headers:{...headers,...options.headers},signal:AbortSignal.timeout(120000)});
let cookie;
try{
 let response;
 if(cfg.ownerPin){ // Bootstrap only: prior legacy deployments have no dedicated scoped backup API.
  const login=await request('/api/login',{method:'POST',headers:{Origin:origin.origin,'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({pin:cfg.ownerPin})});
  if(login.status!==200||(await login.json()).role!=='owner')throw Error('Owner authentication for legacy backup failed');
  cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  response=await request('/api/export?format=zip',{headers:{Cookie:cookie}});
 }else{
  const keyFile=process.env.RECIPE_BACKUP_KEY_FILE;
  if(!keyFile||!isAbsolute(keyFile))throw Error('RECIPE_BACKUP_KEY_FILE must point to private key file');
  const key=(await readFile(keyFile,'utf8')).trim();if(key.length<32)throw Error('Invalid backup key length');
  response=await request('/api/backup',{headers:{Authorization:'Bearer '+key}});
 }
 if(response.status!==200||!response.headers.get('Content-Type')?.toLowerCase().includes('application/zip')||!response.body)throw Error('Backup endpoint did not return ZIP (HTTP '+response.status+')');
 let size=0;const hash=createHash('sha256');
 await pipeline(Readable.fromWeb(response.body),new Transform({transform(chunk,_,done){size+=chunk.length;if(size>400*1024*1024)return done(Error('Backup exceeds supported private upload size'));hash.update(chunk);done(null,chunk)}}),createWriteStream(file,{flags:'wx',mode:0o600}));
 const verified=spawnSync('python3',[fileURLToPath(new URL('verify-backup.py',import.meta.url)),file],{encoding:'utf8',timeout:120000});
 if(verified.status!==0)throw Error('ZIP validation failed: '+(verified.stderr||'verification error').trim().slice(0,220));
 const summary=JSON.parse(verified.stdout);const sha256=hash.digest('hex');
 if(summary.sha256!==sha256||summary.bytes!==size)throw Error('Backup SHA-256/size mismatch');
 const checksumFile=file+'.sha256.json';await writeFile(checksumFile,JSON.stringify(summary,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({file,checksumFile,...summary}));
}catch(err){await unlink(file).catch(()=>{});await unlink(file+'.sha256.json').catch(()=>{});console.error(String(err.message).slice(0,300));process.exitCode=1}
finally{if(cookie)await request('/api/logout',{method:'POST',headers:{Cookie:cookie,Origin:origin.origin}}).catch(()=>{})}
