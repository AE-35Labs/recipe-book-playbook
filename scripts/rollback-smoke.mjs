import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {isAbsolute} from 'node:path';
const previous=process.argv[2];if(!previous||!isAbsolute(previous))throw Error('Pass the absolute previous built Worker module path');
const {default:oldWorker}=await import(pathToFileURL(previous));
import newWorker from '../dist/server/index.js';
import {localEnv} from './local-env.mjs';
const url='https://recipes.test',origin=url;
const call=(w,e,p,method='GET',headers={},body)=>w.fetch(new Request(url+p,{method,headers,body}),e,{waitUntil:p=>p.catch(()=>{})});
const login=async(w,e)=>{const r=await call(w,e,'/api/login','POST',{Origin:origin,'Content-Type':'application/json'},JSON.stringify({pin:'654321'}));assert.equal(r.status,200);return {Cookie:r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),Origin:origin}};
const env=localEnv(),h=await login(oldWorker,env),recipe={title:'Rollback fixture',servings:2,prepMinutes:5,cookMinutes:5,tags:[],ingredients:[{name:'Salt',quantity:null,unit:'to taste'}],directions:['Prepare.'],macrosPerServing:{calories:10,protein:0,fat:0,carbs:0},photo:{origin:'personal',alt:'fixture'}};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1UAAAAASUVORK5CYII=','base64');
const create=async(title,key)=>{let f=new FormData();f.append('recipe',JSON.stringify({...recipe,title}));f.append('photo',new Blob([png],{type:'image/png'}),'test.png');const r=await call(oldWorker,env,'/api/recipes','POST',{...h,'Idempotency-Key':key},f);assert.equal(r.status,201);return r.json()};
const a=await create('active','rollback-active'),b=await create('archived','rollback-archived');
assert.equal((await call(oldWorker,env,'/api/recipes/'+a.id+'/favorite','PUT',{...h,'Content-Type':'application/json'},JSON.stringify({favorite:true}))).status,200);
assert.equal((await call(oldWorker,env,'/api/recipes/'+a.id+'/cooked','POST',{...h,'Idempotency-Key':'rollback-event'})).status,200);
assert.equal((await call(oldWorker,env,'/api/recipes/'+b.id,'DELETE',{...h,'If-Match':'"1"'})).status,200);
const backup=await call(oldWorker,env,'/api/export?format=zip','GET',h),zip=Buffer.from(await backup.arrayBuffer());assert.equal(backup.status,200);
const dest=localEnv(),auth=await login(newWorker,dest),headers={...auth,'Content-Type':'application/zip'};
let v=await call(newWorker,dest,'/api/admin/restore?mode=validate','POST',headers,zip);assert.equal(v.status,200);const check=await v.json();assert.equal(check.canRestore,true);
let restored=await call(newWorker,dest,'/api/admin/restore?mode=apply','POST',{...headers,'X-Restore-Confirm':check.validationDigest},zip);assert.equal(restored.status,201);
for(const [label,w] of [['new',newWorker],['previous',oldWorker],['new-again',newWorker]]){
 const active=await(await call(w,dest,'/api/recipes','GET',auth)).json(),archive=await(await call(w,dest,'/api/archive','GET',auth)).json();
 assert.deepEqual(active.recipes.map(r=>r.id),[a.id]);assert.equal(active.recipes[0].favorite,true);assert.equal(active.recipes[0].timesCooked,1);assert.deepEqual(archive.recipes.map(r=>r.id),[b.id]);
 for(const r of [active.recipes[0],archive.recipes[0]]){const photo=await call(w,dest,r.photo.url,'GET',auth);assert.equal(photo.status,200);assert.ok(png.equals(Buffer.from(await photo.arrayBuffer())))}
 assert.equal((await call(w,dest,'/api/recipes')).status,401);
 console.log(JSON.stringify({stage:label,active:1,archived:1,photoBytesVerified:2,cookHistoryPreserved:true,guestDataGate:true}));
}
