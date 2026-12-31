import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {localEnv} from '../scripts/local-env.mjs';
import worker from '../dist/server/index.js';

test('offline backup verifier checks live-export ZIP format and rejects tampered/corrupt copies',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'cookbook-verify-'));
 try{
  const env=localEnv(),origin='https://recipes.test',call=(p,m='GET',h={},body)=>worker.fetch(new Request(origin+p,{method:m,headers:h,body}),env,{waitUntil:p=>p.catch(()=>{})});
  const login=await call('/api/login','POST',{Origin:origin,'Content-Type':'application/json'},JSON.stringify({pin:'654321'}));assert.equal(login.status,200);
  const cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),auth={Cookie:cookie,Origin:origin};
  const recipe={title:'Fixture recovery verifier',servings:2,prepMinutes:5,cookMinutes:5,tags:[],ingredients:[{name:'Salt',quantity:null,unit:'to taste'}],directions:['Prepare.'],macrosPerServing:{calories:10,protein:0,fat:0,carbs:0},photo:{origin:'personal',alt:'Synthetic test image'}};
  const f=new FormData();f.append('recipe',JSON.stringify(recipe));f.append('photo',new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1UAAAAASUVORK5CYII=','base64')],{type:'image/png'}),'fixture.png');
  const created=await call('/api/recipes','POST',{...auth,'Idempotency-Key':'backup-verifier-fixture'},f);assert.equal(created.status,201);
  const record=await created.json();const cook=await call('/api/recipes/'+record.id+'/cooked','POST',{...auth,'Content-Type':'application/json','Idempotency-Key':'backup-verifier-cook'});assert.equal(cook.status,200);
  const archive=await call('/api/recipes/'+record.id,'DELETE',{...auth,'If-Match':'"1"'});assert.equal(archive.status,200);
  const response=await call('/api/export?format=zip','GET',auth);assert.equal(response.status,200);const zip=Buffer.from(await response.arrayBuffer()),path=join(dir,'verified.zip');writeFileSync(path,zip);
  const helper=fileURLToPath(new URL('../scripts/verify-backup.py',import.meta.url));const verify=p=>spawnSync('python3',[helper,p],{encoding:'utf8'});const result=verify(path);assert.equal(result.status,0,result.stderr);const report=JSON.parse(result.stdout);
  assert.equal(report.active,0);assert.equal(report.archived,1);assert.equal(report.photos,1);assert.equal(report.cookEvents,1);assert.equal(report.bytes,zip.length);assert.equal(report.sha256,createHash('sha256').update(zip).digest('hex'));assert.equal(report.withinRestoreLimits,true);
  const bad=Buffer.from(zip);bad[45]^=0xff;const tamper=join(dir,'tamper.zip');writeFileSync(tamper,bad);assert.notEqual(verify(tamper).status,0);
  const cut=join(dir,'truncated.zip');writeFileSync(cut,zip.subarray(0,-15));assert.notEqual(verify(cut).status,0);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
