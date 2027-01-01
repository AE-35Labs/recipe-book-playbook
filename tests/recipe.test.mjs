import test from 'node:test';
import assert from 'node:assert/strict';
import {localEnv} from '../scripts/local-env.mjs';
import worker,{normalize,encodePush,vapid,allowedPushEndpoint} from '../dist/server/index.js';
const o='https://recipes.test',bot={'Authorization':'Bearer local-test-key-only','Content-Type':'application/json'},base={title:'Steak',servings:2,prepMinutes:5,cookMinutes:10,tags:['Beef','Dinner'],ingredients:[{name:'Steak',quantity:1.5,unit:'lb'},{name:'Salt',quantity:null,unit:'to taste'}],directions:['Sear.','Rest.'],macrosPerServing:{calories:500,protein:50,fat:30,carbs:0},macroNotes:'Estimate',notes:'Private test',sourceUrl:'https://example.com/recipe',sourceAttribution:'Example',photo:null};
function requester(env){return async(p,m='GET',headers={},obj)=>worker.fetch(new Request(o+p,{method:m,headers,body:obj===undefined?undefined:obj instanceof FormData?obj:JSON.stringify(obj)}),env,{waitUntil:p=>p.catch(()=>{})})}
async function login(request){let res=await request('/api/login','POST',{'Origin':o,'Content-Type':'application/json'},{pin:'654321'});assert.equal(res.status,200);return res.headers.get('set-cookie').split(';')[0]}
test('private read, server PIN gate, origin check and rate limit',async()=>{let env=localEnv(),req=requester(env);assert.equal((await req('/api/recipes')).status,401);assert.equal((await req('/api/export?format=json')).status,401);assert.equal((await req('/api/login','POST',{'Content-Type':'application/json'},{pin:'654321'})).status,403);for(let i=0;i<6;i++)assert.equal((await req('/api/login','POST',{'Origin':o,'Content-Type':'application/json'},{pin:'111111'})).status,401);assert.equal((await req('/api/login','POST',{'Origin':o,'Content-Type':'application/json'},{pin:'654321'})).status,429);env=localEnv();req=requester(env);let c=await login(req);assert.equal((await req('/api/recipes','GET',{Cookie:c})).status,200);assert.equal((await req('/api/recipes','POST',{Cookie:c,'Idempotency-Key':'x','Content-Type':'application/json'},base)).status,403);assert.equal((await req('/api/logout','POST',{Cookie:c,Origin:o})).status,200);assert.equal((await req('/api/recipes','GET',{Cookie:c})).status,401)});
test('bot API idempotence, exact ID, revision, macros, no bot delete',async()=>{let env=localEnv(),req=requester(env);env.db.exec("INSERT INTO tag_catalog VALUES ('beef'),('dinner')");let res=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'one'},base);assert.equal(res.status,201);let r=await res.json();assert.equal(r.macrosWholeRecipe.protein,100);assert.equal(r.totalMinutes,15);assert.deepEqual(r.tags,['beef','dinner']);let repeat=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'one'},base);assert.equal(repeat.status,200);assert.equal((await repeat.json()).id,r.id);assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'one'},{...base,title:'Other'})).status,409);let second=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'two'},base);assert.equal(second.status,201);assert.notEqual((await second.json()).id,r.id);assert.equal((await req('/api/recipes/'+r.id,'PUT',bot,base)).status,428);assert.equal((await req('/api/recipes/'+r.id,'PUT',{...bot,'If-Match':'"2"'},base)).status,412);let update=await req('/api/recipes/'+r.id,'PUT',{...bot,'If-Match':'"1"'},{...base,title:'Steak updated'});assert.equal(update.status,200);assert.equal((await update.json()).revision,2);assert.equal((await req('/api/recipes/'+r.id,'DELETE',{...bot,'If-Match':'"2"'})).status,403);assert.equal((await req('/api/recipes','GET',{'Authorization':'Bearer wrong'})).status,401)});
test('photo upload, protection, replacement, export, household delete',async()=>{let env=localEnv(),req=requester(env);let png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1UAAAAASUVORK5CYII=','base64'));let form=new FormData();form.append('recipe',JSON.stringify({...base,photo:{origin:'ai',alt:'Dish'}}));form.append('photo',new Blob([png],{type:'image/png'}),'test.png');let res=await req('/api/recipes','POST',{'Authorization':bot.Authorization,'Idempotency-Key':'pic'},form);assert.equal(res.status,201);let r=await res.json();assert.equal(r.photo.origin,'ai');assert.equal((await req(r.photo.url)).status,401);let c=await login(req);let img=await req(r.photo.url,'GET',{Cookie:c});assert.equal(img.status,200);assert.deepEqual(new Uint8Array(await img.arrayBuffer()),png);let js=await req('/api/export?format=json','GET',{Cookie:c});assert.equal((await js.json()).recipes.length,1);let md=await req('/api/export?format=md','GET',{Cookie:c});assert.match(await md.text(),/Steak/);let zip=await req('/api/export?format=zip','GET',{Cookie:c});let z=Buffer.from(await zip.arrayBuffer());assert.equal(z.readUInt32LE(0),0x04034b50);assert.ok(z.includes(Buffer.from('recipes.md')));assert.ok(z.includes(Buffer.from('photos/'+r.id+'.png')));let del=await req('/api/recipes/'+r.id,'DELETE',{Cookie:c,Origin:o,'If-Match':'"1"'});assert.equal(del.status,200);assert.equal(env.objects.size,1);const trash=(await(await req('/api/admin/deleted','GET',{Cookie:c})).json()).recipes;assert.equal(trash[0].id,r.id);assert.equal((await req('/api/admin/deleted/'+r.id,'DELETE',{Cookie:c,Origin:o,'If-Match':'"'+trash[0].revision+'"'})).status,200);assert.equal(env.objects.size,0)});
test('imperial quantities and safe photo source',()=>{assert.equal(normalize({...base,ingredients:[{name:'Steak',quantity:500,unit:'g'}]}).ingredients[0].unit,'oz');assert.throws(()=>normalize({...base,ingredients:[{name:'Steak',quantity:5,unit:'unsupported'}]}));assert.throws(()=>normalize({...base,sourceUrl:'javascript:alert(1)'}));assert.equal(normalize(base).ingredients[1].quantity,null)});
test('push encryption and VAPID use valid Web Crypto payload',async()=>{let env=localEnv(),ua=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),uaRaw=new Uint8Array(await crypto.subtle.exportKey('raw',ua.publicKey)),auth=crypto.getRandomValues(new Uint8Array(16)),b64=x=>Buffer.from(x).toString('base64url'), payload={title:'New recipe added',body:'Steak',url:'/recipe/test'};let encrypted=await encodePush({p256dh:b64(uaRaw),auth:b64(auth)},payload);let salt=encrypted.slice(0,16),server=encrypted.slice(21,86),key=await crypto.subtle.importKey('raw',server,{name:'ECDH',namedCurve:'P-256'},false,[]),shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:key},ua.privateKey,256)),enc=new TextEncoder(),cat=(...x)=>Buffer.concat(x),hkdf=async(ikm,salt,info,len)=>new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']),len*8)),ikm=await hkdf(shared,auth,cat(enc.encode('WebPush: info\0'),uaRaw,server),32),cek=await hkdf(ikm,salt,enc.encode('Content-Encoding: aes128gcm\0'),16),nonce=await hkdf(ikm,salt,enc.encode('Content-Encoding: nonce\0'),12),plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce},await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['decrypt']),encrypted.slice(86)));assert.equal(plain.at(-1),2);assert.deepEqual(JSON.parse(new TextDecoder().decode(plain.slice(0,-1))),payload);const k=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);env.VAPID_PRIVATE_JWK=JSON.stringify(await crypto.subtle.exportKey('jwk',k.privateKey));env.VAPID_PUBLIC_KEY=b64(new Uint8Array(await crypto.subtle.exportKey('raw',k.publicKey)));env.VAPID_SUBJECT='mailto:test@example.com';let h=await vapid(env,'https://web.push.apple.com/abc'),jwt=h.split('t=')[1].split(',')[0],[head,body,sg]=jwt.split('.');assert.ok(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},k.publicKey,Buffer.from(sg,'base64url'),enc.encode(head+'.'+body)));assert.equal(JSON.parse(Buffer.from(body,'base64url').toString()).aud,'https://web.push.apple.com');assert.equal(allowedPushEndpoint('https://web.push.apple.com/abc'),true);assert.equal(allowedPushEndpoint('https://evil.com/abc'),false)});

test('guest ownership is enforced server-side, persists across same-device logins, owner can delete all',async()=>{
 let env=localEnv(),req=requester(env),owner=await login(req);
 let own=await req('/api/recipes','POST',{Cookie:owner,Origin:o,'Content-Type':'application/json','Idempotency-Key':'owner'},base);assert.equal(own.status,201);let owned=await own.json();assert.equal(owned.canDelete,true);
 const guestLogin=async(device='')=>{let r=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json',...(device?{Cookie:device}:{})},{pin:'123456'});assert.equal(r.status,200);assert.equal((await r.json()).role,'guest');let c=r.headers.getSetCookie().map(x=>x.split(';')[0]);return{session:c.find(x=>x.startsWith('recipe_session=')),device:c.find(x=>x.startsWith('recipe_device='))}};
 let g=await guestLogin(),other=await guestLogin();
 let guest=await req('/api/recipes','GET',{Cookie:g.session});let list=(await guest.json()).recipes;assert.equal(list.find(x=>x.id===owned.id).canDelete,false);
 assert.equal((await req('/api/recipes/'+owned.id,'DELETE',{Origin:o,Cookie:g.session,'If-Match':'"1"'})).status,403);
 let created=await req('/api/recipes','POST',{Cookie:g.session,Origin:o,'Content-Type':'application/json','Idempotency-Key':'guest'},base);assert.equal(created.status,201);let gr=await created.json();assert.equal(gr.canDelete,true);
 assert.equal((await req('/api/recipes/'+gr.id,'DELETE',{Origin:o,Cookie:other.session,'If-Match':'"1"'})).status,403);
 const same=await guestLogin(g.device);assert.equal((await req('/api/recipes/'+gr.id,'DELETE',{Origin:o,Cookie:same.session,'If-Match':'"1"'})).status,200);
 assert.equal((await req('/api/recipes/'+owned.id,'DELETE',{Origin:o,Cookie:owner,'If-Match':'"1"'})).status,200)
});
test('structured URL import extracts metadata, preserves missing macros, converts units, rejects unsafe URLs',async()=>{
 const {extractRecipeHtml,safeRecipeUrl,importedIngredient}=await import('../dist/server/index.js');
 for(const bad of ['http://example.com/recipe','https://127.0.0.1/foo','https://localhost/foo','https://10.0.0.1/x','https://a.internal/x','https://a.chatgpt.site/x','https://user:pass@example.com/x'])assert.throws(()=>safeRecipeUrl(bad));
 assert.equal(importedIngredient('1 1/2 cups flour').quantity,1.5);assert.equal(importedIngredient('500 g steak').unit,'oz');assert.ok(importedIngredient('500 g steak').note);
 assert.equal(importedIngredient('1-2 tsp salt').quantity,null);
 let data={'@context':'https://schema.org','@graph':[{'@type':'Recipe',name:'Test &amp; Steak',recipeYield:'4 servings',prepTime:'PT5M',cookTime:'PT15M',recipeIngredient:['500 g steak','2 tbsp butter','Salt to taste'],recipeInstructions:[{'@type':'HowToStep',text:'Cook at 200°C.'}],recipeCategory:'Dinner',nutrition:{calories:'400 kcal',proteinContent:'30 g'},author:{name:'Test Author'}}]};
 let html='<script type="application/ld+json">'+JSON.stringify(data)+'</script>';
 let result=extractRecipeHtml(html,'https://recipes.example.com/steak');assert.equal(result.draft.title,'Test & Steak');assert.equal(result.draft.servings,4);assert.equal(result.draft.macrosPerServing.carbs,null);assert.equal(result.draft.macrosPerServing.protein,30);assert.match(result.draft.directions[0],/392°F/);assert.equal(result.draft.sourceAttribution,'Test Author');assert.ok(result.warnings.length);assert.throws(()=>extractRecipeHtml('<html>no recipe</html>','https://recipes.example.com/'))
});
test('shell assets are fingerprinted and revalidated without breaking offline cache routes',async()=>{let req=requester(localEnv());let home=await req('/');const body=await home.text(),version=body.match(/name="recipe-app-build" content="([a-f0-9]+)"/)?.[1];assert.ok(version);assert.match(body,new RegExp('/app\\.js\\?v='+version));assert.match(body,new RegExp('/style\\.css\\?v='+version));assert.match(home.headers.get('cache-control'),/no-cache/);let app=await req('/app.js?v='+version);let js=await app.text();assert.match(js,/The recipes we love/);assert.match(js,/cards-view/);assert.match(app.headers.get('cache-control'),/must-revalidate/);let sw=await req('/sw.js');let swText=await sw.text();assert.ok(swText.includes("recipe-shell-"+version));assert.ok(swText.includes('/app.js?v='+version));assert.match(swText,/u\.pathname\+u\.search/);assert.match(swText,/cache:'no-cache'/);let mf=await req('/manifest.webmanifest?v='+version);assert.ok((await mf.json()).icons.every(i=>i.src.endsWith('?v='+version)))});
test('shared favorites and explicit cooking events survive edits and count retries only once',async()=>{
 let env=localEnv(),req=requester(env),owner=await login(req),headers={Cookie:owner,Origin:o,'Content-Type':'application/json'},create=await req('/api/recipes','POST',{...headers,'Idempotency-Key':'new'},base);let r=await create.json();assert.equal(r.favorite,false);assert.equal(r.timesCooked,0);assert.equal((await req('/api/recipes/'+r.id,'GET',{Cookie:owner}).then(x=>x.json())).timesCooked,0);let f=await req('/api/recipes/'+r.id+'/favorite','PUT',headers,{favorite:true});assert.equal((await f.json()).favorite,true);assert.equal((await req('/api/recipes/'+r.id+'/favorite','PUT',bot,{favorite:false})).status,403);
 let first=await req('/api/recipes/'+r.id+'/cooked','POST',{...headers,'Idempotency-Key':'cook-1'});let c=await first.json();assert.equal(c.timesCooked,1);assert.ok(c.lastCookedAt);
 let again=await req('/api/recipes/'+r.id+'/cooked','POST',{...headers,'Idempotency-Key':'cook-1'});assert.equal((await again.json()).timesCooked,1);
 let two=await req('/api/recipes/'+r.id+'/cooked','POST',{...headers,'Idempotency-Key':'cook-2'});assert.equal((await two.json()).timesCooked,2);
 assert.equal((await req('/api/recipes/'+r.id+'/cooked','POST',{...bot,'Idempotency-Key':'fake'})).status,403);
 let updated=await req('/api/recipes/'+r.id,'PUT',{...headers,'If-Match':'"1"'},{...base,title:'Steak updated'});let u=await updated.json();assert.equal(u.timesCooked,2);assert.equal(u.favorite,true);assert.equal(u.revision,2);let exported=await req('/api/export?format=json','GET',{Cookie:owner});let backup=await exported.json();assert.equal(backup.cookEvents.length,2);assert.equal(backup.recipes[0].favorite,true);assert.equal(backup.recipes[0].timesCooked,2);
 let remove=await req('/api/recipes/'+r.id+'/favorite','PUT',headers,{favorite:false});assert.equal((await remove.json()).favorite,false);
});

test('recipe source is linked prominently beneath title and preserved in exports',async()=>{
 const {runInNewContext}=await import('node:vm');
 let req=requester(localEnv()),app=await (await req('/app.js')).text();
 let fn=app.slice(app.indexOf('function sourceMarkup('),app.indexOf('function renderDetail('));
 const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const ctx={URL,e:escape,S:{servings:2,offline:false},fmt:String,humanTime:String,banner:()=>'',favoriteButton:()=>'',photo:()=>'',tags:()=>'',cookedLabel:()=>'',lastCooked:()=>'',quantity:String};
 runInNewContext(app.slice(app.indexOf('const unitLabel='),app.indexOf('function el('))+fn,ctx);
 const source={...base,title:'Import fixture',sourceAttribution:'Example Kitchen · Test Author',sourceUrl:'https://food.example.com/example-recipe/',totalMinutes:15};
 const markup=ctx.detailMarkup(source);
 assert.ok(markup.indexOf('class="recipe-source"')>markup.indexOf('<h1>Import fixture</h1>'));
 assert.ok(markup.indexOf('class="recipe-source"')<markup.indexOf('class="tag-list"'));
 assert.match(markup,/Source:.*href="https:\/\/food\.example\.com\/example-recipe\/"[^>]*>Example Kitchen · Test Author/);
 assert.match(ctx.sourceMarkup({sourceUrl:'https://example.com/recipe'}),/>example\.com/);
 assert.match(ctx.sourceMarkup({sourceAttribution:'Family recipe <3',sourceUrl:null}),/Family recipe &lt;3/);
 assert.equal(ctx.sourceMarkup({sourceUrl:'javascript:alert(1)'}),'');
 assert.equal(ctx.sourceMarkup({}),'');
 const owner=await login(req),res=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'attribution'},source);
 assert.equal(res.status,201);const created=await res.json();
 assert.equal(created.sourceAttribution,source.sourceAttribution);assert.equal(created.sourceUrl,source.sourceUrl);
 const exportData=await (await req('/api/export?format=json','GET',{Cookie:owner})).json();
 assert.equal(exportData.recipes[0].sourceAttribution,source.sourceAttribution);
 assert.equal(exportData.recipes[0].sourceUrl,source.sourceUrl);
});

test('equipment and ingredient groups persist, render scaled and independently checkable, and export',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req);
 const data={...base,equipment:['Cast-iron skillet','Food processor'],ingredients:[{name:'Beef',quantity:1,unit:'lb',group:'Patties'},{name:'Eggs',quantity:3,unit:'each',group:'Buns'},{name:'Cheese',quantity:4,unit:'slice',group:'patties'},{name:'Salt',quantity:null,unit:'to taste'}]};
 let created=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'grouped'},data);assert.equal(created.status,201);let r=await created.json();assert.deepEqual(r.equipment,data.equipment);assert.deepEqual(r.ingredients,data.ingredients);
 assert.deepEqual((await (await req('/api/recipes/'+r.id,'GET',{Cookie:owner})).json()).equipment,data.equipment);
 let retry=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'grouped'},data);assert.equal(retry.status,200);assert.equal((await retry.json()).id,r.id);
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'invalid-equip'},{...data,equipment:'Skillet'})).status,400);
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'invalid-group'},{...data,ingredients:[{name:'Beef',quantity:1,unit:'lb',group:123}]})).status,400);
 const {runInNewContext}=await import('node:vm');const app=await (await req('/app.js')).text();
 const fn=app.slice(app.indexOf('function equipmentMarkup('),app.indexOf('function detailMarkup('));
 const ctx={e:x=>String(x??'').replaceAll('<','&lt;').replaceAll('>','&gt;'),S:{servings:4,cooked:new Set(['i2'])},quantity:(n,f)=>n===null?'':String(n*f)};
 runInNewContext(app.slice(app.indexOf('const unitLabel='),app.indexOf('function el('))+fn,ctx);
 assert.match(ctx.equipmentMarkup(r),/Cast-iron skillet.*Food processor/);
 let detail=ctx.ingredientGroups(r);
 assert.equal((detail.match(/>Patties<\/h3>/g)||[]).length,1);assert.match(detail,/>2 lb<\/span><span>Beef/);assert.match(detail,/>8 slices<\/span><span>Cheese/);assert.match(detail,/>Other ingredients</);assert.match(detail,/To taste/);
 let cook=ctx.ingredientGroups(r,'cook');assert.equal((cook.match(/data-check="i\d+"/g)||[]).length,4);assert.match(cook,/data-check="i2" checked/);assert.match(cook,/data-check="i1" ><span><b>6 Eggs/);
 assert.doesNotMatch(ctx.ingredientGroups(base),/ingredient-group-heading/);assert.equal(ctx.equipmentMarkup(base),'');
 assert.match(app,/name="|function ingredientRow/);assert.match(app,/Equipment \(optional, one item per line\)/);assert.match(app,/class="in-group"/);
 let update=await req('/api/recipes/'+r.id,'PUT',{...bot,'If-Match':'"1"'},{...data,equipment:['Skillet']});assert.equal(update.status,200);let u=await update.json();assert.deepEqual(u.equipment,['Skillet']);assert.equal(u.ingredients[0].group,'Patties');
 let json=await (await req('/api/export?format=json','GET',{Cookie:owner})).json();assert.deepEqual(json.recipes[0].equipment,['Skillet']);assert.equal(json.recipes[0].ingredients[1].group,'Buns');
 let md=await (await req('/api/export?format=md','GET',{Cookie:owner})).text();assert.match(md,/## Equipment\n- Skillet/);assert.match(md,/### Patties\n- 1 lb Beef\n- 4 slice Cheese/);assert.match(md,/### Buns/);
 let legacy=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'legacy'},base);assert.equal(legacy.status,201);let x=await legacy.json();assert.deepEqual(x.equipment,[]);assert.equal(x.ingredients[0].group,undefined);
 let rec=await env.DB.prepare('SELECT document FROM recipes WHERE id=?').bind(x.id).first();assert.equal(JSON.parse(rec.document).equipment,undefined);
});

test('two save controls submit the same form; charcoal theme and favicon are served',async()=>{
 const req=requester(localEnv());const html=await(await req('/')).text(),app=await(await req('/app.js')).text(),css=await(await req('/style.css')).text();
 assert.match(html,/href="\/favicon\.ico\?v=[a-f0-9]+"/);let icon=await req('/favicon.ico');assert.equal(icon.status,200);assert.equal(icon.headers.get('content-type'),'image/x-icon');assert.equal(Buffer.from(await icon.arrayBuffer()).readUInt32LE(0),0x00010000);
 assert.match(app,/id="save-top" type="submit" form="recipe-form"/);assert.match(app,/id="save" type="submit"/);assert.match(app,/querySelectorAll\('\.recipe-save'\)/);assert.match(app,/if\(saving\|\|!addTags\(\)\)return/);
 assert.match(app,/recipeTheme/);assert.match(app,/id="theme-dark"/);assert.match(css,/\[data-theme=dark\]/);assert.match(css,/--paper:#2a2d30/);assert.match(app,/Microsoft Edge/);assert.match(app,/Open as Web App/);assert.match(app,/Install page as app/);
});

test('save failure report includes safe trace and client fallback is authenticated and deduplicated',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),logs=[],original=console.error;
 console.error=(...x)=>logs.push(x.join(' '));
 try{
 const res=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'test-safe-error'},{title:'Do not log this recipe body',ingredients:[]});assert.equal(res.status,400);const body=await res.json();assert.ok(body.errorId);
 const log=JSON.parse(logs[0]);assert.equal(log.id,body.errorId);assert.equal(log.kind,'recipe-save-failure');assert.equal(log.operation,'create');assert.equal(log.origin,'bot-api');assert.equal(log.status,400);assert.equal(log.reason,'Invalid ingredients');assert.doesNotMatch(logs[0],/Do not log this|local-test-key-only|test-safe-error/);
 const post={"id":"23456789-1234-4234-9234-123456789abc",operation:'edit',failureType:'connection',recipeId:'00000000-0000-0000-0000-000000000000',revision:1,description:'do not log arbitrary content'};
 assert.equal((await req('/api/support/save-failure','POST',bot,post)).status,403);assert.equal((await req('/api/support/save-failure','POST',{Cookie:owner,'Content-Type':'application/json'},post)).status,403);
 const h={Cookie:owner,Origin:o,'Content-Type':'application/json'};assert.equal((await req('/api/support/save-failure','POST',h,post)).status,200);assert.equal((await req('/api/support/save-failure','POST',h,post)).status,200);
 let reported=logs.filter(x=>x.includes(post.id));assert.equal(reported.length,1);assert.match(reported[0],/outcome unconfirmed/);assert.doesNotMatch(reported[0],/do not log arbitrary content/);
 assert.equal((await (await req('/api/recipes','GET',{Cookie:owner})).json()).recipes.length,0)
 }finally{console.error=original}
});

test('durable support inbox is monitor-key-only, excludes recipe data, and recognizes recovered retries',async()=>{
 const req=requester(localEnv()),owner=await login(req),support={'Authorization':'Bearer local-support-only','Content-Type':'application/json'};
 assert.equal((await req('/api/support/inbox','GET',bot)).status,401);assert.equal((await req('/api/support/inbox','GET',{Cookie:owner})).status,401);assert.equal((await req('/api/recipes','GET',support)).status,401);
 const head={...bot,'Idempotency-Key':'recoverable'};let failed=await req('/api/recipes','POST',head,{...base,ingredients:[]});assert.equal(failed.status,400);let error=await failed.json();
 let inbox=await (await req('/api/support/inbox','GET',support)).json();assert.equal(inbox.failures.length,1);assert.equal(inbox.failures[0].id,error.errorId);assert.equal(inbox.failures[0].reason,'Invalid ingredients');assert.equal(inbox.failures[0].origin,'bot-api');
 assert.equal((await req('/api/recipes','POST',head,base)).status,201);assert.equal((await (await req('/api/support/inbox','GET',support)).json()).failures.length,0);
 let f=await (await req('/api/recipes','POST',{...bot,'Idempotency-Key':'other-invalid'},{...base,servings:-1})).json();let ack=await req('/api/support/inbox','POST',support,{ids:[f.errorId],disposition:'attention'});assert.equal(ack.status,200);assert.equal((await ack.json()).updated,1);
 assert.equal((await (await req('/api/support/inbox','GET',support)).json()).failures.length,0);assert.equal((await req('/api/support/inbox','POST',bot,{ids:[f.errorId],disposition:'attention'})).status,401);
});

test('encrypted webhook configuration, one cloud dispatch, atomic claim, publishing and failure routing',async()=>{
 const env=localEnv(),calls=[],originalFetch=globalThis.fetch;
 globalThis.fetch=async(url,opts)=>{calls.push({url:String(url),headers:opts.headers,body:JSON.parse(opts.body)});return new Response('ok',{status:200})};
 const req=async(p,m='GET',headers={},obj)=>worker.fetch(new Request(o+p,{method:m,headers,body:obj===undefined?undefined:JSON.stringify(obj)}),env,undefined);
 const owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'},webhook='https://hooks.example.com/automations/webhook/test-intake',testSecret='local-only-fixture-sender-secret';
 try{
 assert.equal((await req('/api/intake/config','GET',bot)).status,403);
 let guest=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}),gc=guest.headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0];
 assert.equal((await req('/api/intake/config','POST',{Cookie:gc,Origin:o,'Content-Type':'application/json'},{url:webhook,senderKey:testSecret})).status,403);
 const gh={Cookie:gc,Origin:o,'Content-Type':'application/json'};
 assert.equal((await req('/api/intake/config','GET',gh)).status,403);
 assert.equal((await req('/api/intake/config','DELETE',gh)).status,403);
 assert.equal((await req('/api/intake/test-support','POST',gh,{})).status,403);
 assert.equal((await req('/api/intake/config','GET')).status,401);
 assert.equal((await req('/settings/advanced','GET',{Cookie:owner})).status,200);
 assert.equal((await req('/settings','GET',{Cookie:gc})).status,200);
 const guestAdvanced=await req('/settings/advanced','GET',{Cookie:gc});assert.equal(guestAdvanced.status,302);assert.equal(guestAdvanced.headers.get('Location'),'/settings');
 assert.equal(calls.length,0);

 assert.equal((await req('/api/intake/config','POST',oh,{url:'https://example.com/steal',senderKey:testSecret})).status,400);
 assert.equal((await req('/api/intake','POST',oh,{url:'https://food.example.com/steak'})).status,503);
 let conf=await req('/api/intake/config','POST',oh,{url:webhook,senderKey:testSecret});assert.equal(conf.status,200);assert.deepEqual(await conf.json(),{configured:true});
 let encrypted=await env.DB.prepare('SELECT encrypted_key,iv FROM recipe_intake_config').bind().first();assert.ok(encrypted.encrypted_key&&encrypted.iv);assert.ok(!JSON.stringify(encrypted).includes(testSecret));
 assert.equal((await req('/api/intake','POST',oh,{url:'https://127.0.0.1/secret'})).status,400);
 const source='https://food.example.com/steak';
 let first=await req('/api/intake','POST',oh,{url:source+'?utm_source=test'});assert.equal(first.status,202);let q=(await first.json()).submission;assert.equal(q.url,source);
 assert.equal(calls.length,1);assert.equal(calls[0].url,webhook);assert.equal(calls[0].headers.Authorization,'Bearer '+testSecret);assert.equal(calls[0].headers['X-Automation-Key'],testSecret);
 assert.deepEqual(calls[0].body,{version:1,kind:'recipe-intake',submissionId:q.id,url:source,submittedAt:q.submittedAt});
 let dup=await req('/api/intake','POST',oh,{url:source});assert.equal((await dup.json()).submission.id,q.id);assert.equal(calls.length,1);
 const create=()=>req('/api/recipes','POST',{...bot,'Idempotency-Key':q.id},{...base,sourceUrl:source});
 assert.equal((await create()).status,409);
 assert.equal((await req('/api/intake/'+q.id+'/claim','POST',oh,{})).status,403);
 const claim=await req('/api/intake/'+q.id+'/claim','POST',bot,{});assert.equal((await claim.json()).claimed,true);
 assert.equal((await(await req('/api/intake/'+q.id+'/claim','POST',bot,{})).json()).claimed,false);
 const recipe=await create();assert.equal(recipe.status,201);const d=await recipe.json();
 let list=await(await req('/api/intake','GET',oh)).json();assert.equal(list.submissions[0].status,'completed');assert.equal(list.submissions[0].recipeId,d.id);
 assert.equal((await req('/api/intake/'+q.id+'/outcome','POST',bot,{status:'completed',recipeId:d.id})).status,200);
 assert.equal((await create()).status,200);
 let already=await(await req('/api/intake','POST',oh,{url:source})).json();assert.equal(already.existing,true);assert.equal(already.recipeId,d.id);
 let second=(await(await req('/api/intake','POST',oh,{url:'https://food.example.com/other'})).json()).submission;await req('/api/intake/'+second.id+'/claim','POST',bot,{});
 let failure=await(await req('/api/intake/'+second.id+'/outcome','POST',bot,{status:'failed',code:'source-unavailable',detail:'do not retain secret contents'})).json();assert.equal(failure.submission.status,'failed');assert.match(failure.submission.detail,/private or unavailable/);
 assert.ok(!calls.some(x=>x.body.kind==='recipe-failure'&&/private or unavailable/.test(x.body.reason)));assert.ok(!calls.some(x=>JSON.stringify(x.body).includes('do not retain')));
 let diagnostic=await req('/api/intake/test-support','POST',oh,{});assert.equal(diagnostic.status,200);assert.ok(calls.some(x=>x.body.kind==='recipe-failure'&&x.body.reason==='Support channel test (no recipe mutation)'));
 assert.equal((await(await req('/api/recipes','GET',{Cookie:owner})).json()).recipes.length,1)
 }finally{globalThis.fetch=originalFetch}
});

test('owner-only tag management removes the exact tag atomically and protects all recipe content',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const guest=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}),gh={Cookie:guest.headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0],Origin:o,'Content-Type':'application/json'};
 const add=async(key,d)=>(await req('/api/recipes','POST',{...oh,'Idempotency-Key':key},d)).json();
 const a=await add('tag-a',{...base,tags:['Beef','Dinner','Beef ribs']}),b=await add('tag-b',{...base,title:'Second',tags:['beef']}),c=await add('tag-c',{...base,title:'Third',tags:['dinner']});
 assert.equal((await req('/api/admin/tags')).status,401);
 for(const h of [gh,bot]){assert.equal((await req('/api/admin/tags','GET',h)).status,403);assert.equal((await req('/api/admin/tags','POST',h,{tag:'beef'})).status,403)}
 assert.equal((await req('/api/admin/tags','POST',{Cookie:owner,'Content-Type':'application/json'},{tag:'beef'})).status,403);
 assert.deepEqual((await(await req('/api/admin/tags','GET',oh)).json()).tags,[{tag:'beef',recipeCount:2},{tag:'beef ribs',recipeCount:1},{tag:'dinner',recipeCount:2}]);
 assert.equal((await req('/api/recipes/'+a.id+'/favorite','PUT',oh,{favorite:true})).status,200);
 assert.equal((await req('/api/recipes/'+a.id+'/cooked','POST',{...oh,'Idempotency-Key':'tag-cook'},{})).status,200);
 const removed=await req('/api/admin/tags','POST',oh,{tag:'beef'});assert.equal(removed.status,200);assert.deepEqual(await removed.json(),{removedFrom:2,tags:[{tag:'beef ribs',recipeCount:1},{tag:'dinner',recipeCount:2}]});
 let after=(await(await req('/api/recipes','GET',oh)).json()).recipes;assert.equal(after.length,3);
 const ra=after.find(x=>x.id===a.id),rb=after.find(x=>x.id===b.id),rc=after.find(x=>x.id===c.id);
 assert.deepEqual(ra.tags,['dinner','beef ribs']);assert.deepEqual(rb.tags,[]);assert.deepEqual(rc.tags,['dinner']);
 assert.equal(ra.revision,2);assert.equal(rb.revision,2);assert.equal(rc.revision,1);
 assert.deepEqual(ra.ingredients,a.ingredients);assert.deepEqual(ra.directions,a.directions);assert.deepEqual(ra.macrosPerServing,a.macrosPerServing);assert.equal(ra.favorite,true);assert.equal(ra.timesCooked,1);assert.equal(ra.notes,a.notes);
 assert.equal((await req('/api/recipes/'+a.id,'PUT',{...oh,'If-Match':'"1"'},base)).status,412);
 assert.equal((await(await req('/api/admin/tags','POST',oh,{tag:'beef'})).json()).removedFrom,0);
 const js=await(await req('/app.js')).text(),settings=js.slice(js.indexOf('async function renderSettings()'),js.indexOf('async function clearOffline()'));
 assert.ok(settings.indexOf('id="signout"')<settings.indexOf('id="advanced-settings"'));
 assert.ok(settings.includes("S.role==='owner'?"));
 assert.ok(js.includes('id="tag-admin-list"'));assert.ok(js.includes('tagManagement()+recipeBotSettings()'));
});

test('URL intake review updates the already-saved card without creating another',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const made=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'review-example'},{...base,title:'Bot published recipe'});
 assert.equal(made.status,201);const r=await made.json();
 const unchanged=await(await req('/api/recipes/'+r.id,'GET',oh)).json();assert.equal(unchanged.id,r.id);assert.equal(unchanged.revision,1);
 const changed=await req('/api/recipes/'+r.id,'PUT',{...oh,'If-Match':'"1"'},{...base,title:'Reviewed recipe',tags:['beef','family favorite']});
 assert.equal(changed.status,200);const saved=await changed.json();assert.equal(saved.id,r.id);assert.equal(saved.revision,2);assert.deepEqual(saved.tags,['beef','family favorite']);
 const list=(await(await req('/api/recipes','GET',oh)).json()).recipes;assert.equal(list.length,1);assert.equal(list[0].title,'Reviewed recipe');
 const js=await(await req('/app.js')).text();assert.ok(js.includes('Review &amp; edit'));assert.ok(js.includes('Already saved to your recipe book.'));assert.ok(js.includes('editor-current-photo'));
 const vm=await import('node:vm'),start=js.indexOf('async function reviewSavedRecipe('),end=js.indexOf('function updateIntakePanel()',start),readyStart=js.indexOf('function visibleIntakes('),readyEnd=js.indexOf('const UNITS=',readyStart);
 let calls=[],state={view:'home',offline:false,reviewOpening:false,pendingReview:'request-1',recipes:[]},doc={hidden:false};
 const ctx=vm.createContext({S:state,document:doc,api:async path=>{calls.push(['get',path]);return r},rememberReview:id=>{state.pendingReview=id;calls.push(['pending',id])},setRoute:path=>calls.push(['route',path]),editRecipe:(...args)=>calls.push(['edit',...args]),showToast:msg=>calls.push(['toast',msg])});
 vm.runInContext(js.slice(readyStart,readyEnd)+js.slice(start,end),ctx);
 assert.equal(ctx.visibleIntakes([{id:'request-1',status:'processing'}],null).length,1);
 assert.equal(ctx.visibleIntakes([{id:'request-1',status:'completed',recipeId:r.id}],'request-2').length,0);
 assert.equal(ctx.visibleIntakes([{id:'request-1',status:'completed',recipeId:r.id}],'request-1')[0].recipeId,r.id);
 assert.equal(ctx.visibleIntakes([{id:'request-1',status:'completed',recipeId:r.id}],null).length,0);
 assert.doesNotMatch(js.slice(js.indexOf('async function refreshIntakes('),js.indexOf('function renderHome(')),/await reviewSavedRecipe/);
 doc.hidden=true;assert.equal(await ctx.reviewSavedRecipe(r.id,'request-1',true),false);assert.equal(calls.length,0);doc.hidden=false;state.view='edit';assert.equal(await ctx.reviewSavedRecipe(r.id,'request-1',true),false);state.view='home';
 assert.equal(await ctx.reviewSavedRecipe(r.id,'request-1',true),true);assert.equal(state.pendingReview,null);assert.equal(state.recipes[0].id,r.id);assert.deepEqual(calls[0],['get','/api/recipes/'+r.id]);assert.equal(calls.at(-1)[0],'edit');assert.equal(calls.at(-1)[1].id,r.id);assert.equal(calls.at(-1).at(-1),true);
});

test('persistent standalone tags appear in editors, bot reads and exports without requiring any recipes',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const guest=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}),gh={Cookie:guest.headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0],Origin:o,'Content-Type':'application/json'};
 const payload={action:'add',tags:[' Beef ','Family Favorites','beef']};
 assert.equal((await req('/api/admin/tags','POST',gh,payload)).status,403);assert.equal((await req('/api/admin/tags','POST',bot,payload)).status,403);
 assert.equal((await req('/api/admin/tags','POST',oh,{action:'add',tags:['   ']})).status,400);
 let added=await req('/api/admin/tags','POST',oh,payload);assert.equal(added.status,200);assert.deepEqual(await added.json(),{added:2,tags:[{tag:'beef',recipeCount:0},{tag:'family favorites',recipeCount:0}]});
 assert.equal((await(await req('/api/admin/tags','POST',oh,payload)).json()).added,0);
 for(const h of [gh,oh,bot])assert.deepEqual(await(await req('/api/tags','GET',h)).json(),{tags:['beef','family favorites']});
 assert.equal((await req('/api/tags')).status,401);
 const list=await(await req('/api/recipes','GET',bot)).json();assert.equal(list.recipes.length,0);assert.deepEqual(list.tags,['beef','family favorites']);
 const recipe=await req('/api/recipes','POST',{...oh,'Idempotency-Key':'new-tag-recipe'},{...base,tags:['beef','dinner']});assert.equal(recipe.status,201);const r=await recipe.json();
 assert.deepEqual((await(await req('/api/admin/tags','GET',oh)).json()).tags,[{tag:'beef',recipeCount:1},{tag:'dinner',recipeCount:1},{tag:'family favorites',recipeCount:0}]);
 assert.equal((await req('/api/recipes/'+r.id,'DELETE',{...oh,'If-Match':'"1"'})).status,200);
 assert.deepEqual(await(await req('/api/tags','GET',bot)).json(),{tags:['beef','dinner','family favorites']});
 const exp=await(await req('/api/export?format=json','GET',oh)).json();assert.deepEqual(exp.tags,['beef','dinner','family favorites']);assert.equal(exp.recipes.length,0);
 const md=await(await req('/api/export?format=md','GET',oh)).text();assert.match(md,/family favorites/);
 assert.deepEqual(await(await req('/api/admin/tags','POST',oh,{tag:'family favorites'})).json(),{removedFrom:0,tags:[{tag:'beef',recipeCount:0},{tag:'dinner',recipeCount:0}]});
 const js=await(await req('/app.js')).text();assert.match(js,/New tags appear in the recipe editor even before they are used/);assert.match(js,/Browser \/ web app notifications must be enabled/);
});

test('complete export is owner-only; single-recipe share sends readable scaled text, not private app access',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'},g=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}),gh={Cookie:g.headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0]};
 for(const format of ['json','md','zip']){assert.equal((await req('/api/export?format='+format,'GET',gh)).status,403);assert.equal((await req('/api/export?format='+format,'GET',oh)).status,200)}
 const js=await(await req('/app.js')).text(),start=js.indexOf('function recipeShareText('),end=js.indexOf('function openShareFallback(',start),fmtStart=js.indexOf('const fmt='),fmtEnd=js.indexOf('function el(',fmtStart);
 const vm=await import('node:vm'),ctx=vm.createContext({URL});vm.runInContext(js.slice(fmtStart,fmtEnd)+js.slice(start,end),ctx);
 const r={...base,sourceUrl:'https://example.com/recipe?token=secret',photo:{url:'/api/photos/private'},equipment:['Skillet'],ingredients:[{...base.ingredients[0],group:'Patties'},base.ingredients[1]]};
 const shared=ctx.recipeShareText(r,4);assert.match(shared,/4 servings/);assert.match(shared,/3 lb Steak/);assert.match(shared,/Patties:/);assert.match(shared,/1\. Sear\./);assert.match(shared,/500 kcal/);assert.match(shared,/Source: Example/);assert.match(shared,/https:\/\/example\.com\/recipe/);assert.doesNotMatch(shared,/Private test|token=secret|\/api\/photos|chatgpt\.site/);
 assert.match(js,/id="share-recipe"/);assert.match(js,/navigator\.share\(\{title:r\.title,text\}\)/);assert.match(js,/Copy recipe/);assert.match(js,/Open email/);
 const settings=js.slice(js.indexOf('async function renderSettings()'),js.indexOf('async function clearOffline()'));assert.ok(!settings.includes('Export all recipes'));assert.ok(js.includes('tagManagement()+recipeBotSettings()+exportSettings()'));
});

test('installation followed by notification instructions share one guide and preserve notification controls',async()=>{
 const req=requester(localEnv()),js=await(await req('/app.js')).text(),settings=js.slice(js.indexOf('async function renderSettings()'),js.indexOf('async function clearOffline()'));
 assert.ok(settings.includes('Install &amp; Notifications'));const install=settings.indexOf('1. Install the app'),notify=settings.indexOf('2. Enable notifications'),toggle=settings.indexOf('id="toggle-push"'),end=settings.indexOf('<h2>Device access</h2>');assert.ok(install>0&&notify>install&&toggle>notify&&end>toggle);assert.ok(!settings.includes('<h2>Notifications</h2>'));assert.ok(settings.includes('Browser / web app notifications must be enabled'));assert.ok(settings.includes('Notification.requestPermission()'));
});

test('URL intake is preferred, manual form optional, unreliable direct import no longer offered',async()=>{
 const req=requester(localEnv()),js=await(await req('/app.js')).text();assert.ok(js.includes('PREFERRED</div><h2>Add from a recipe URL'));assert.ok(js.includes('OPTIONAL</span> <span class="manual-summary-title">Add manually'));assert.ok(js.includes('Nutrition is optional.'));assert.ok(js.includes('id="manual-entry"><summary>'));assert.ok(!js.includes('Import structured draft manually'));assert.ok(!js.includes("api('/api/import'"));assert.ok(js.includes("queueButton.addEventListener('click',queueRecipe)"));assert.ok(js.includes('id="recipe-form"'));
});

test('completed intake is retained but hidden after a household save, not a bot edit or stale revision',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const made=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'intake-review-state'},base);const r=await made.json(),id=crypto.randomUUID(),ts=new Date().toISOString();
 await env.DB.prepare("INSERT INTO recipe_intake(id,source_url,actor,status,submitted_at,updated_at,recipe_id) VALUES (?,?,?,'completed',?,?,?)").bind(id,base.sourceUrl,'owner',ts,ts,r.id).run();
 const read=async()=>(await(await req('/api/intake','GET',oh)).json()).submissions.find(x=>x.id===id);
 assert.equal((await read()).reviewedAt,null);
 assert.equal((await req('/api/recipes/'+r.id,'PUT',{...bot,'If-Match':'"1"'},{...base,title:'Bot photo repair'})).status,200);assert.equal((await read()).reviewedAt,null);
 assert.equal((await req('/api/recipes/'+r.id,'PUT',{...oh,'If-Match':'"1"'},base)).status,412);assert.equal((await read()).reviewedAt,null);
 assert.equal((await req('/api/recipes/'+r.id,'PUT',{...oh,'If-Match':'"2"'},{...base,title:'Household reviewed'})).status,200);
 const item=await read();assert.ok(item.reviewedAt);assert.equal(item.status,'completed');assert.equal(item.recipeId,r.id);
 assert.equal((await(await req('/api/recipes','GET',oh)).json()).recipes.length,1);
 const js=await(await req('/app.js')).text();assert.ok(js.includes('visibleIntakes(S.intakes,S.pendingReview)'));assert.ok(js.includes("if(S.view==='home'&&v!=='home'){rememberReview(null);resetBulk()}"));
 const dup=await req('/api/intake','POST',oh,{url:base.sourceUrl});assert.equal(dup.status,200);assert.equal((await dup.json()).recipeId,r.id);
});

test('manual nutrition is optional and unknown values are not zero; bot publishing still requires macros',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const omitted={...base,title:'Family recipe'};delete omitted.macrosPerServing;
 const r=await req('/api/recipes','POST',{...oh,'Idempotency-Key':'manual-no-nutrition'},omitted);assert.equal(r.status,201);const recipe=await r.json();const empty={calories:null,protein:null,fat:null,carbs:null};assert.deepEqual(recipe.macrosPerServing,empty);assert.deepEqual(recipe.macrosWholeRecipe,empty);
 const partial=await req('/api/recipes/'+recipe.id,'PUT',{...oh,'If-Match':'"1"'},{...omitted,macrosPerServing:{calories:123,protein:null,fat:0}});assert.equal(partial.status,200);const saved=await partial.json();assert.deepEqual(saved.macrosPerServing,{calories:123,protein:null,fat:0,carbs:null});assert.deepEqual(saved.macrosWholeRecipe,{calories:246,protein:null,fat:0,carbs:null});
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'missing-bot-macros'},omitted)).status,400);
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'invalid-bot-macros'},{...base,macrosPerServing:{...base.macrosPerServing,carbs:null}})).status,400);
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'good-bot-macros'},base)).status,201);
 const js=await(await req('/app.js')).text();assert.ok(js.includes('Nutrition not available'));assert.ok(js.includes('Nutrition per serving (optional)'));assert.ok(js.includes('Nothing will be assumed to be zero.'));assert.ok(js.includes('Add recipe from link'));assert.ok(js.includes('Reading source and preparing recipe…'));assert.ok(js.includes('id="manual-entry"><summary>'));
 const vm=await import('node:vm'),start=js.indexOf('function recipeShareText('),end=js.indexOf('function openShareFallback(',start),fmtStart=js.indexOf('const fmt='),fmtEnd=js.indexOf('function el(',fmtStart);const ctx=vm.createContext({URL});vm.runInContext(js.slice(fmtStart,fmtEnd)+js.slice(start,end),ctx);
 assert.doesNotMatch(ctx.recipeShareText(recipe),/NUTRITION PER SERVING/);const text=ctx.recipeShareText(saved);assert.match(text,/123 kcal/);assert.match(text,/0 g fat/);assert.doesNotMatch(text,/0 g protein|0 g carbs/);
});

test('optional manual form is constrained to the disclosure content width and nested grids can shrink',async()=>{
 const req=requester(localEnv()),css=await(await req('/style.css')).text();
 assert.ok(css.includes('.edit .form{width:100%;max-width:100%;grid-template-columns:minmax(0,1fr)}'));
 assert.ok(css.includes('.edit .form-section{width:100%;max-width:100%;grid-template-columns:minmax(0,1fr)}'));
 assert.ok(css.includes('.manual-entry-intro .editor-toolbar{width:100%;max-width:100%;margin:0;justify-content:flex-end}'));
 assert.ok(css.includes('.manual-entry-intro{width:100%;max-width:100%;scroll-margin-top:105px}'));
});

test('To taste is capitalized in recipe, cook mode, selector, share and Markdown while stored unit is unchanged',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const created=await(await req('/api/recipes','POST',{...bot,'Idempotency-Key':'taste'},base)).json();assert.equal(created.ingredients[1].unit,'to taste');
 const md=await(await req('/api/export?format=md','GET',oh)).text();assert.match(md,/To taste Salt/);
 const js=await(await req('/app.js')).text();assert.ok(js.includes("u==='to taste'?'To taste'"));assert.match(js,/ingredientDisplay\(i,factor\)/);assert.ok(js.includes("e(unitLabel(u)||'none')"));
 const vm=await import('node:vm'),start=js.indexOf('function recipeShareText('),end=js.indexOf('function openShareFallback(',start),fmtStart=js.indexOf('const fmt='),fmtEnd=js.indexOf('function el(',fmtStart);const ctx=vm.createContext({URL});vm.runInContext(js.slice(fmtStart,fmtEnd)+js.slice(start,end),ctx);assert.match(ctx.recipeShareText(created),/To taste Salt/);
});

test('owner-only trash restores complete records, prevents stale writes and duplicate publishing, purges expired records', async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const guest=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}),gc=guest.headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0],gh={Cookie:gc,Origin:o,'Content-Type':'application/json'};
 let png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1UAAAAASUVORK5CYII=','base64'),source='https://food.example.com/testing/';
 const input={...base,sourceUrl:source,tags:['beef','favorites'],equipment:['Skillet'],photo:{origin:'original',alt:'Dish'}};
 const form=new FormData();form.append('recipe',JSON.stringify(input));form.append('photo',new Blob([png],{type:'image/png'}),'dish.png');
 let saved=await req('/api/recipes','POST',{Authorization:bot.Authorization,'Idempotency-Key':'trash-original'},form);assert.equal(saved.status,201);let r=await saved.json();
 const id=r.id,detail='/api/recipes/'+id,trash='/api/admin/deleted',item=trash+'/'+id;
 assert.equal((await req(detail+'/favorite','PUT',oh,{favorite:true})).status,200);assert.equal((await req(detail+'/cooked','POST',{...oh,'Idempotency-Key':'trash-cook'})).status,200);
 assert.equal((await req(detail,'DELETE',{...gh,'If-Match':'"1"'})).status,403);
 let del=await req(detail,'DELETE',{...oh,'If-Match':'"1"'});assert.equal(del.status,200);assert.equal((await del.json()).recoverable,true);
 assert.equal((await req(detail,'GET',oh)).status,404);assert.equal((await req(detail,'GET',bot)).status,404);
 assert.equal((await req(r.photo.url,'GET',oh)).status,404);assert.equal((await req(detail+'/favorite','PUT',oh,{favorite:false})).status,404);assert.equal((await req(detail+'/cooked','POST',{...oh,'Idempotency-Key':'trash-cook2'})).status,404);assert.equal((await req(detail,'PUT',{...bot,'If-Match':'"1"'},base)).status,404);
 assert.equal((await(await req('/api/recipes','GET',oh)).json()).recipes.length,0);
 assert.equal((await req(trash,'GET',gh)).status,403);assert.equal((await req(trash,'GET',bot)).status,403);assert.equal((await req(trash,'GET')).status,401);
 let row=(await(await req(trash,'GET',oh)).json()).recipes[0];assert.equal(row.id,id);assert.equal(row.revision,2);assert.equal(row.favorite,true);assert.equal(row.timesCooked,1);assert.deepEqual(row.ingredients,r.ingredients);assert.deepEqual(row.tags,r.tags);assert.equal(Date.parse(row.expiresAt)-Date.parse(row.deletedAt),30*86400000);
 assert.equal((await req(row.photo.url,'GET',gh)).status,403);assert.equal((await req(row.photo.url,'GET',bot)).status,403);assert.deepEqual(Buffer.from(await(await req(row.photo.url,'GET',oh)).arrayBuffer()),png);
 assert.equal((await req(item+'/restore','POST',{...gh,'If-Match':'"2"'})).status,403);assert.equal((await req(item,'DELETE',{...bot,'If-Match':'"2"'})).status,403);
 assert.equal((await req(item+'/restore','POST',{...oh,'If-Match':'"1"'})).status,412);
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'new-message'},{...base,sourceUrl:source+'?utm_source=test',photo:null})).status,409);
 assert.equal((await req('/api/intake','POST',oh,{url:source})).status,409);
 let backup=await(await req('/api/export?format=json','GET',oh)).json();assert.equal(backup.recipes.length,0);assert.equal(backup.recentlyDeleted[0].id,id);assert.equal(backup.cookEvents[0].recipeId,id);
 let zip=Buffer.from(await(await req('/api/export?format=zip','GET',oh)).arrayBuffer());assert.ok(zip.includes(Buffer.from('photos/'+id+'.png')));
 const restored=await req(item+'/restore','POST',{...oh,'If-Match':'"2"'});assert.equal(restored.status,200);let active=await restored.json();assert.equal(active.id,id);assert.equal(active.revision,3);assert.equal(active.favorite,true);assert.equal(active.timesCooked,1);assert.equal(active.canDelete,true);assert.equal(active.deletedAt,undefined);assert.deepEqual(Buffer.from(await(await req(active.photo.url,'GET',oh)).arrayBuffer()),png);
 assert.equal((await(await req(trash,'GET',oh)).json()).recipes.length,0);
 assert.equal((await req(detail,'DELETE',{...oh,'If-Match':'"1"'})).status,412);
 assert.equal((await req(detail,'DELETE',{...oh,'If-Match':'"3"'})).status,200);
 await env.DB.prepare('UPDATE recipes SET deleted_at=? WHERE id=?').bind(new Date(Date.now()-31*86400000).toISOString(),id).run();
 assert.equal((await req(item+'/restore','POST',{...oh,'If-Match':'"4"'})).status,404);
 assert.equal((await(await req('/api/recipes','GET',oh)).json()).recipes.length,0);
 assert.equal(env.objects.size,0);assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM recipes WHERE id=?').bind(id).first()).n,0);
 assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM cook_events WHERE recipe_id=?').bind(id).first()).n,0);
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'trash-original'},{...base,sourceUrl:source})).status,409);
 const fresh=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'intentional-new-after-expiry'},{...base,sourceUrl:source});assert.equal(fresh.status,201)
});

test('recently deleted hides intake review and owner restoration does not reopen it',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const source='https://food.example.com/intake-trash',id=crypto.randomUUID(),ts=new Date().toISOString();
 await env.DB.prepare("INSERT INTO recipe_intake (id,source_url,actor,status,submitted_at,updated_at) VALUES (?,?,?,'processing',?,?)").bind(id,source,'owner',ts,ts).run();
 const made=await req('/api/recipes','POST',{...bot,'Idempotency-Key':id},{...base,sourceUrl:source});assert.equal(made.status,201);const r=await made.json();
 assert.equal((await(await req('/api/intake','GET',oh)).json()).submissions[0].recipeId,r.id);
 await req('/api/recipes/'+r.id,'DELETE',{...oh,'If-Match':'"1"'});assert.equal((await(await req('/api/intake','GET',oh)).json()).submissions.length,0);
 await req('/api/admin/deleted/'+r.id+'/restore','POST',{...oh,'If-Match':'"2"'});assert.ok((await(await req('/api/intake','GET',oh)).json()).submissions[0].reviewedAt);
 const js=await(await req('/app.js')).text();assert.match(js,/archiveSettings\(\)/);assert.match(js,/30 days/);assert.match(js,/Clear permanently/);assert.match(js,/removeOfflineRecipe\(r.id\)/)
});

test('photo intake accepts ordered multiple pages, claims privately, publishes once, cleans input scans',async()=>{
 const env=localEnv(),calls=[],originalFetch=globalThis.fetch;globalThis.fetch=async(url,opts)=>{calls.push({url:String(url),body:JSON.parse(opts.body)});return new Response('ok',{status:200})};
 const req=async(p,m='GET',headers={},obj)=>worker.fetch(new Request(o+p,{method:m,headers,body:obj===undefined?undefined:obj instanceof FormData?obj:JSON.stringify(obj)}),env,undefined);
 try{
 const owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'},guest=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}),gc=guest.headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0],gh={Cookie:gc,Origin:o,'Content-Type':'application/json'};
 await req('/api/intake/config','POST',oh,{url:'https://hooks.example.com/automations/webhook/test-intake',senderKey:'local-only-fixture-sender-secret'});
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1UAAAAASUVORK5CYII=','base64'),png2=Buffer.concat([png,Buffer.from([0])]);
 const upload=()=>{let f=new FormData();f.append('photos',new Blob([png],{type:'image/png'}),'page-1.png');f.append('photos',new Blob([png2],{type:'image/png'}),'page-2.png');f.append('sourceNote','Family cookbook');return f};
 const headers={Cookie:gc,Origin:o};
 assert.equal((await req('/api/intake/photo','POST',{},upload())).status,401);
 const result=await req('/api/intake/photo','POST',headers,upload());assert.equal(result.status,202);let q=(await result.json()).submission;
 assert.equal(q.kind,'photo');assert.equal(q.url,null);assert.equal(q.pageCount,2);assert.equal(q.sourceNote,'Family cookbook');
 const source='/api/intake/'+q.id+'/photos';
 assert.deepEqual(calls[0].body,{version:1,kind:'recipe-photo-intake',submissionId:q.id,pageCount:2,submittedAt:q.submittedAt});
 assert.ok(!JSON.stringify(calls[0].body).includes('Family cookbook'));assert.equal(env.objects.size,2);
 const duplicate=await req('/api/intake/photo','POST',headers,upload());assert.equal(duplicate.status,200);assert.equal((await duplicate.json()).submission.id,q.id);assert.equal(calls.length,1);
 assert.equal((await req(source,'GET',bot)).status,404);assert.equal((await req(source,'GET',oh)).status,403);assert.equal((await req(source+'/1','GET',gh)).status,403);
 const claim=await req('/api/intake/'+q.id+'/claim','POST',bot,{});assert.equal((await claim.json()).claimed,true);
 let manifest=await(await req(source,'GET',bot)).json();assert.equal(manifest.photos.length,2);assert.equal(manifest.sourceNote,'Family cookbook');assert.equal(manifest.photos[0].path,source+'/1');
 assert.deepEqual(Buffer.from(await(await req(manifest.photos[0].path,'GET',bot)).arrayBuffer()),png);assert.deepEqual(Buffer.from(await(await req(manifest.photos[1].path,'GET',bot)).arrayBuffer()),png2);
 const recipe={...base,title:'Family cookbook steak',sourceUrl:null,sourceAttribution:'Family cookbook · photographed recipe'};
 const published=await req('/api/recipes','POST',{...bot,'Idempotency-Key':q.id},recipe);assert.equal(published.status,201);const saved=await published.json();
 assert.equal((await(await req('/api/intake','GET',gh)).json()).submissions[0].recipeId,saved.id);
 assert.equal((await req(source,'GET',bot)).status,404);assert.equal(env.objects.size,0);
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':q.id},recipe)).status,200);assert.equal((await(await req('/api/recipes','GET',gh)).json()).recipes.length,1);
 const same=await req('/api/intake/photo','POST',headers,upload());assert.equal(same.status,200);assert.equal((await same.json()).recipeId,saved.id);assert.equal(calls.length,1);
 assert.equal((await(await req('/api/recipes/'+saved.id,'GET',gh)).json()).canDelete,true);
 const js=await(await req('/app.js')).text();assert.match(js,/Take photo/);assert.match(js,/Choose photos/);assert.match(js,/Add recipe from photos/);
 }finally{globalThis.fetch=originalFetch}
});

test('unavailable link notifies only submitting device, never support channel, and hides failure from others',async()=>{
 const env=localEnv(),calls=[],originalFetch=globalThis.fetch;globalThis.fetch=async(url,opts)=>{calls.push({url:String(url),body:opts.headers['Content-Type']==='application/json'?JSON.parse(opts.body):'encrypted'});return new Response('ok',{status:200})};
 const req=async(p,m='GET',headers={},obj)=>worker.fetch(new Request(o+p,{method:m,headers,body:obj===undefined?undefined:JSON.stringify(obj)}),env,undefined);
 try{
 const owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const guestLogin=async()=>{const g=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'});return {Cookie:g.headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0],Origin:o,'Content-Type':'application/json'}};
 const g=await guestLogin(),other=await guestLogin();
 await req('/api/intake/config','POST',oh,{url:'https://hooks.example.com/automations/webhook/test-intake',senderKey:'local-only-fixture-sender-secret'});
 const key=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);env.VAPID_PRIVATE_JWK=JSON.stringify(await crypto.subtle.exportKey('jwk',key.privateKey));env.VAPID_PUBLIC_KEY=Buffer.from(await crypto.subtle.exportKey('raw',key.publicKey)).toString('base64url');env.VAPID_SUBJECT='mailto:test@example.com';
 const ua=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),pub=Buffer.from(await crypto.subtle.exportKey('raw',ua.publicKey)).toString('base64url'),secret=Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
 for(const [headers,endpoint] of [[oh,'https://web.push.apple.com/owner-fixture'],[g,'https://web.push.apple.com/guest-fixture'],[other,'https://web.push.apple.com/other-fixture']])assert.equal((await req('/api/push/subscription','POST',headers,{endpoint,keys:{p256dh:pub,auth:secret}})).status,201);
 const q=(await(await req('/api/intake','POST',g,{url:'https://food.example.com/private-recipe'})).json()).submission;
 await req('/api/intake/'+q.id+'/claim','POST',bot,{});
 const failure=await req('/api/intake/'+q.id+'/outcome','POST',bot,{status:'failed',code:'source-unavailable'});assert.equal(failure.status,200);assert.match((await failure.json()).submission.detail,/private or unavailable/);
 assert.deepEqual(calls.map(c=>c.url),['https://hooks.example.com/automations/webhook/test-intake','https://web.push.apple.com/guest-fixture']);
 const mine=(await(await req('/api/intake','GET',g)).json()).submissions;assert.equal(mine[0].id,q.id);assert.equal(mine[0].status,'failed');
 assert.equal((await(await req('/api/intake','GET',oh)).json()).submissions.length,0);assert.equal((await(await req('/api/intake','GET',other)).json()).submissions.length,0);
 assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM recipe_support_failures').bind().first()).n,0);
 await req('/api/intake/'+q.id+'/outcome','POST',bot,{status:'failed',code:'source-unavailable'});assert.equal(calls.length,2);assert.equal((await req('/api/intake/'+q.id+'/dismiss','POST',oh)).status,404);assert.equal((await req('/api/intake/'+q.id+'/dismiss','POST',g)).status,200);assert.ok((await(await req('/api/intake','GET',g)).json()).submissions[0].reviewedAt)
 }finally{globalThis.fetch=originalFetch}
});

test('all recipe images use compact responsive frames and manually uploaded dish photos are optimized',async()=>{
 const req=requester(localEnv()),style=await(await req('/style.css')).text(),app=await(await req('/app.js')).text();
 assert.match(style,/\.detailphoto\{width:100%;max-width:380px;max-height:285px;aspect-ratio:4\/3/);
 assert.match(style,/\.detailphoto \.photo\{object-fit:contain/);
 assert.match(style,/\.cardphoto\{max-height:230px\}/);
 assert.match(style,/\.detailphoto\{max-width:320px;max-height:240px\}/);
 assert.match(app,/async function optimizeDishPhoto/);
 assert.match(app,/1200\/bitmap\.width,1200\/bitmap\.height/);
 assert.match(app,/Avoid video screenshots with play buttons or text overlays/);
 assert.match(app,/preparedDish=await optimizeDishPhoto\(file\)/)
});

test('bot creation enriches existing catalog tags and useful equipment, retries stay stable, no new tags',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),h={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const catalog=['ground beef','beef','eggs','dairy','baked','chicken','cheese','burgers'];
 await req('/api/admin/tags','POST',h,{action:'add',tags:catalog});
 const data={...base,title:'Cheesy burgers',tags:['unknown source tag'],equipment:['Measuring cups','Measuring spoons','Food processor','Mixing bowl'],ingredients:[{name:'Ground beef',quantity:1,unit:'lb'},{name:'Eggs',quantity:2,unit:'each'},{name:'Cheddar cheese',quantity:2,unit:'oz'}],directions:['Blend eggs in a food processor.','Use a stand mixer.','Preheat the oven and bake in a baking dish.','Sear in a cast-iron skillet.']};
 let res=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'enrich'},data);assert.equal(res.status,201);
 const card=await res.json();assert.deepEqual([...card.tags].sort(),['baked','beef','burgers','cheese','dairy','eggs','ground beef']);
 assert.deepEqual(card.equipment,['Food processor','Stand mixer','Oven','Cast-iron skillet','Baking dish']);
 assert.deepEqual((await(await req('/api/tags','GET',bot)).json()).tags,[...catalog].sort());
 await req('/api/admin/tags','POST',h,{tag:'beef'});
 res=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'enrich'},data);assert.equal(res.status,200);assert.equal((await res.json()).id,card.id);
 const after=await req('/api/recipes/'+card.id,'GET',h).then(r=>r.json());assert.ok(!after.tags.includes('beef'));
 const changed=await req('/api/recipes/'+card.id,'PUT',{...bot,'If-Match':'"'+after.revision+'"'},{...data,tags:['beef','made-up tag','eggs']});assert.equal(changed.status,200);assert.deepEqual((await changed.json()).tags,['eggs']);
});

test('household rating is exclusive through edit, bot update, favorite, export and restore; reversible',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),h={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 let r=await req('/api/recipes','POST',{...h,'Idempotency-Key':'dislike'},base).then(r=>r.json());assert.equal(r.disliked,false);
 r=await req('/api/recipes/'+r.id,'PUT',{...h,'If-Match':'"1"'},{...base,disliked:true}).then(r=>r.json());assert.equal(r.disliked,true);
 r=await req('/api/recipes/'+r.id+'/favorite','PUT',h,{favorite:true}).then(r=>r.json());assert.equal(r.disliked,false);assert.equal(r.favorite,true);
 r=await req('/api/recipes/'+r.id+'/rating','PUT',h,{rating:'disliked'}).then(r=>r.json());assert.equal(r.disliked,true);assert.equal(r.favorite,false);
 r=await req('/api/recipes/'+r.id,'PUT',{...bot,'If-Match':'"2"'},{...base,disliked:false}).then(r=>r.json());assert.equal(r.disliked,true);assert.equal(r.favorite,false);
 assert.equal((await(await req('/api/export?format=json','GET',h)).json()).recipes[0].disliked,true);
 assert.match(await(await req('/api/export?format=md','GET',h)).text(),/Not liked: yes/);
 assert.equal((await req('/api/recipes/'+r.id,'DELETE',{...h,'If-Match':'"3"'})).status,200);
 r=await req('/api/admin/deleted/'+r.id+'/restore','POST',{...h,'If-Match':'"4"'}).then(r=>r.json());assert.equal(r.disliked,true);
 r=await req('/api/recipes/'+r.id,'PUT',{...h,'If-Match':'"5"'},{...base,disliked:false}).then(r=>r.json());assert.equal(r.disliked,false);assert.equal(r.favorite,false);
 const js=await(await req('/app.js')).text();assert.match(js,/name="disliked"/);assert.match(js,/Not liked/);
});

test('optional review is ephemeral, never auto-opens; completed requests hidden on leaving, failed requests unaffected',async()=>{
 const {runInNewContext}=await import('node:vm'),js=await(await requester(localEnv())('/app.js')).text();
 let state={view:'home',pendingReview:'a',offline:false},ctx={S:state,main:{},nav:{},document:{querySelector:()=>({})},window:{scrollTo(){}},releaseWake(){},resetMobileHeader(){},resetBulk(){}};
 runInNewContext(js.slice(js.indexOf('function rememberReview('),js.indexOf('const UNITS='))+js.slice(js.indexOf('function setView('),js.indexOf('async function api(')),ctx);
 const rows=[{id:'a',status:'completed',recipeId:'card'},{id:'b',status:'completed',recipeId:'old'},{id:'c',status:'processing'},{id:'d',status:'failed'}];
 assert.deepEqual(Array.from(ctx.visibleIntakes(rows,state.pendingReview),x=>x.id),['a','c','d']);
 ctx.setView('settings','');assert.equal(state.pendingReview,null);ctx.setView('home','');
 assert.deepEqual(Array.from(ctx.visibleIntakes(rows,state.pendingReview),x=>x.id),['c','d']);
 ctx.rememberReview('a');ctx.rememberReview(null);assert.equal(ctx.visibleIntakes(rows,state.pendingReview).length,2);
 assert.doesNotMatch(js.slice(js.indexOf('async function refreshIntakes('),js.indexOf('function updateHomeTags(')),/reviewSavedRecipe\(/);
});

test('rating API atomically switches, clears, rejects bot/invalid requests and preserves ratings during edits',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),h={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const created=await req('/api/recipes','POST',{...h,'Idempotency-Key':'rating-test'},base).then(r=>r.json()),path='/api/recipes/'+created.id;
 let state=await req(path+'/rating','PUT',h,{rating:'favorite'}).then(r=>r.json());assert.equal(state.favorite,true);assert.equal(state.disliked,false);
 state=await req(path+'/rating','PUT',h,{rating:'disliked'}).then(r=>r.json());assert.equal(state.favorite,false);assert.equal(state.disliked,true);
 state=await req(path+'/rating','PUT',h,{rating:'favorite'}).then(r=>r.json());assert.equal(state.favorite,true);assert.equal(state.disliked,false);
 state=await req(path+'/rating','PUT',h,{rating:'none'}).then(r=>r.json());assert.equal(state.favorite,false);assert.equal(state.disliked,false);
 assert.equal((await req(path+'/rating','PUT',bot,{rating:'favorite'})).status,403);assert.equal((await req(path+'/rating','PUT',h,{rating:'both'})).status,400);
 await req(path+'/rating','PUT',h,{rating:'favorite'});
 state=await req(path,'PUT',{...h,'If-Match':'"1"'},{...base,disliked:true}).then(r=>r.json());assert.equal(state.favorite,false);assert.equal(state.disliked,true);
 state=await req(path,'PUT',{...h,'If-Match':'"2"'},base).then(r=>r.json());assert.equal(state.favorite,false);assert.equal(state.disliked,true);
 assert.throws(()=>env.db.prepare('UPDATE recipes SET favorite=1,disliked=1 WHERE id=?').run(created.id));
 const js=await(await req('/app.js')).text(),html=await(await req('/')).text(),css=await(await req('/style.css')).text();
 assert.match(html,/id="home-btn" class="ghost">All Recipes/);assert.match(js,/el\('#home-btn',showAllRecipes\)/);assert.match(js,/class="secondary prominent-share" id="edit"/);
 assert.doesNotMatch(js,/dislike-badge/);assert.match(css,/\.rating-button\[aria-pressed=true\] svg\{fill:currentColor\}/);
 const {runInNewContext}=await import('node:vm'),ctx={S:{offline:false},e:String};
 runInNewContext(js.slice(js.indexOf('const RATING_ICONS='),js.indexOf('function replaceRecipe(')),ctx);
 const markup=ctx.favoriteButton({id:'r',favorite:false,disliked:true},'rating-detail');assert.match(markup,/data-rating="favorite"[^>]*aria-pressed="false"/);assert.match(markup,/data-rating="disliked"[^>]*aria-pressed="true"/);assert.equal((markup.match(/<svg /g)||[]).length,2);
 const gallery=ctx.favoriteButton({id:'r',favorite:false,disliked:true});assert.equal((gallery.match(/<svg /g)||[]).length,1);assert.doesNotMatch(gallery,/data-rating="disliked"/);
 assert.match(ctx.dislikeIndicator({disliked:true}),/class="dislike-indicator" role="img" aria-label="Not liked"/);assert.equal(ctx.dislikeIndicator({disliked:false}),'');
 assert.ok(js.includes("e(r.title)+dislikeIndicator(r)+'</h2>"));
 assert.match(css,/\.list-view \.rating-card\{left:121px;right:auto;top:10px\}/);
 const nav={S:{query:'x',selected:new Set(['dairy']),favoritesOnly:true},goHome:()=>{},resetBulk:()=>{}};runInNewContext(js.slice(js.indexOf('function showAllRecipes('),js.indexOf('function errorBox(')),nav);nav.showAllRecipes();assert.equal(nav.S.query,'');assert.equal(nav.S.selected.size,0);assert.equal(nav.S.favoritesOnly,false);
});

test('compact header hides on meaningful downward scroll, reappears on upward scroll and stays visible on desktop',async()=>{
 const js=await(await requester(localEnv())('/app.js')).text(),css=await(await requester(localEnv())('/style.css')).text(),{runInNewContext}=await import('node:vm'),ctx={};
 runInNewContext(js.slice(js.indexOf('function nextHeaderState('),js.indexOf('function updateHeaderHeight(')),ctx);
 let state=ctx.nextHeaderState(130,0,false,true,108);assert.equal(state.hidden,true);
 state=ctx.nextHeaderState(133,state.anchor,state.hidden,true,108);assert.equal(state.hidden,true);
 state=ctx.nextHeaderState(130,state.anchor,state.hidden,true,108);assert.equal(state.hidden,true);
 state=ctx.nextHeaderState(120,state.anchor,state.hidden,true,108);assert.equal(state.hidden,false);
 assert.equal(ctx.nextHeaderState(200,0,false,false,79).hidden,false);
 assert.equal(ctx.nextHeaderState(0,150,true,true,108).hidden,false);
 assert.match(css,/\.mobile-header-hidden \.masthead\{transform:translateY\(-105%\)/);
 assert.match(css,/\.mobile-header-hidden \.cook \.sticky-actions\{top:0\}/);
 assert.match(js,/window.addEventListener\('scroll',onHeaderScroll,\{passive:true\}\)/);
});

test('partial nutrition, unspecified ingredient amounts and estimated timing survive API and export; old notes are labeled',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),h={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const d={...base,title:'Slider recipe',nutritionScope:'partial',nutritionScopeNote:'Buns only; patty and cheese excluded.',timeEstimated:true,timeNotes:'Includes prep, baking, and estimated skillet time.',ingredients:[{name:'Ground beef',quantity:null,unit:'not specified'},{name:'Salt',quantity:null,unit:'to taste'}]};
 let r=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'partial'},d);assert.equal(r.status,201);let c=await r.json();assert.equal(c.nutritionScope,'partial');assert.equal(c.nutritionScopeNote,d.nutritionScopeNote);assert.equal(c.timeEstimated,true);assert.equal(c.ingredients[0].unit,'not specified');assert.equal(c.ingredients[1].unit,'to taste');
 r=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'old-partial'},{...base,ingredients:[{name:'Ground beef',quantity:null,unit:'to taste',group:'For the Sliders (quantities not specified in source)'}],macroNotes:'Estimated per bun ONLY; fillings excluded.',notes:'Prep time is an estimate.'});assert.equal(r.status,201);c=await r.json();assert.equal(c.nutritionScope,'partial');assert.match(c.nutritionScopeNote,/Bun only/);assert.equal(c.ingredients[0].unit,'not specified');assert.equal(c.timeEstimated,true);
 r=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'partial-invalid'},{...d,nutritionScopeNote:''});assert.equal(r.status,400);
 r=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'unknown'},{...base,nutritionScope:'unknown',nutritionScopeNote:'Source quantities are insufficient.',macrosPerServing:{calories:null,protein:null,fat:null,carbs:null}});assert.equal(r.status,201);assert.equal((await r.json()).nutritionScope,'unknown');
 const md=await(await req('/api/export?format=md','GET',h)).text();assert.match(md,/partial nutrition/);assert.match(md,/Amount not specified/);assert.match(md,/estimated/);
 const js=await(await req('/app.js')).text();assert.match(js,/Partial nutrition — see recipe for details/);assert.match(js,/Partial nutrition — not the full recipe/);assert.match(js,/Partial batch/);
});

test('shortcut opens secure Add Recipe shell with prefilled source only, no automatic submission; status is nontechnical',async()=>{
 const req=requester(localEnv()),html=await req('/add');assert.equal(html.status,200);assert.match(await html.text(),/Recipe Book/);
 const js=await(await req('/app.js')).text(),{runInNewContext}=await import('node:vm'),ctx={URL,URLSearchParams};
 runInNewContext(js.slice(js.indexOf('function sharedRecipeLink('),js.indexOf('function goHome(')),ctx);
 const source='https://x.com/a/status/123?s=20&t=1';assert.equal(ctx.sharedRecipeLink('#url='+encodeURIComponent(source)),source);assert.equal(ctx.sharedRecipeLink('#url='+encodeURIComponent('javascript:alert(1)')),'');assert.equal(ctx.sharedRecipeLink('#url='+encodeURIComponent('https://u:p@example.com/')),'');
 assert.match(js,/location.pathname==='\/add'\?openSharedRecipe\(\)/);assert.match(js,/e\(sharedUrl\|\|draft\?\.sourceUrl\|\|''\)/);
 assert.doesNotMatch(js.slice(js.indexOf('function openSharedRecipe('),js.indexOf('function goHome(')),/api\(/);
 assert.match(js,/Recipe added!/);assert.match(js,/View recipe/);assert.match(js,/Usually takes 1–3 minutes/);
});

test('public routing shell discloses no data and rejected anonymous writes do not trigger support',async()=>{
 const env=localEnv(),req=requester(env);
 const shell=await req('/add');assert.equal(shell.status,200);assert.match(shell.headers.get('X-Robots-Tag'),/noindex/);assert.match(await (await req('/robots.txt')).text(),/Disallow: \//);
 for(const path of ['/api/recipes','/api/tags','/api/intake','/api/admin/tags','/api/admin/deleted','/api/export?format=json','/api/intake/config','/api/support/inbox','/api/photos/00000000-0000-0000-0000-000000000000'])assert.equal((await req(path)).status,401,path);
 assert.equal((await req('/api/recipes','POST',{Origin:o,'Content-Type':'application/json','Idempotency-Key':'unauth'},base)).status,401);
 assert.equal((await req('/api/recipes','POST',{...bot,Authorization:'Bearer incorrect','Idempotency-Key':'bad-bot'},base)).status,401);
 assert.equal((await req('/api/recipes/00000000-0000-0000-0000-000000000000','PUT',{Origin:o,'Content-Type':'application/json','If-Match':'"1"'},base)).status,401);
 assert.equal((await (await req('/api/support/inbox','GET',{Authorization:'Bearer local-support-only'})).json()).failures.length,0);
});

test('parallel PIN attempts are bounded before checking credentials',async()=>{
 const env=localEnv(),req=requester(env);
 const outcomes=await Promise.all(Array.from({length:16},()=>req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'111111'})));
 assert.equal(outcomes.filter(r=>r.status===401).length,6);
 assert.equal(outcomes.filter(r=>r.status===429).length,10);
 assert.equal((await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'654321'})).status,429);
 const counts=env.db.prepare("SELECT count FROM attempts WHERE key='all'").get();assert.equal(counts.count,6);
});

test('serving scaler changes explicitly identified batch directions and suggestions, never heat or time',async()=>{
 const js=await(await requester(localEnv())('/app.js')).text(),{runInNewContext}=await import('node:vm'),ctx={};
 runInNewContext(js.slice(js.indexOf('const fmt='),js.indexOf('function el(')),ctx);
 const bomb={servings:3,ingredients:[{name:'Ground beef',quantity:1,unit:'lb'},{name:'Eggs',quantity:2,unit:'each'}]};
 assert.equal(ctx.scaledDirection('Divide the mixture into 6 equal patties (2 per bomb). Air-fry at 400°F for 16 minutes.',bomb,6),'Divide the mixture into 12 equal patties (2 per bomb). Air-fry at 400°F for 16 minutes.');
 assert.equal(ctx.scaledDirection('Mix 1 lb ground beef and 2 eggs. Cook for 16 minutes.',bomb,6),'Mix 2 lb ground beef and 4 eggs. Cook for 16 minutes.');
 assert.equal(ctx.scaledDirection('Use 2 eggs per serving and a 4-inch pan.',bomb,6),'Use 2 eggs per serving and a 4-inch pan.');
 assert.match(ctx.scaledIngredientNote({note:'Optional suggested starting point: 3 small wedges (~3 oz total, about 1 oz per bomb).'},2),/6 small wedges \(~6 oz total, about 1 oz per bomb\)/);
 assert.match(ctx.scaledIngredientNote({note:'Optional suggested starting point: 6–9 slices (2–3 slices per bomb to wrap completely).'},2),/12–18 slices \(2–3 slices per bomb/);
 assert.equal(ctx.scaledIngredientNote({note:'Use 3 wedges as shown in source.'},2),'Use 3 wedges as shown in source.');
 const eggs=ctx.ingredientDisplay({name:'Eggs',quantity:2,unit:'each'},4/3);assert.equal(eggs.amount,'2 ⅔');assert.match(eggs.countTip,/⅔ of a beaten egg/);assert.equal(ctx.ingredientDisplay({name:'Eggs',quantity:2,unit:'each'},2).amount,'4');
 assert.equal(ctx.stepTimerMinutes('Air fry at 400°F for 16 minutes.'),16);assert.equal(ctx.stepTimerMinutes('Bake for 10–11 minutes.'),10);
 assert.match(ctx.scalingGuidance(bomb,6),/times, temperatures and pan sizes do not scale/);
});
test('metric culinary amounts and Celsius ranges converted, source notes separate and nutrition grams unchanged',async()=>{
 const env=localEnv(),req=requester(env),r={...base,ingredients:[{name:'Beef',quantity:500,unit:'g',note:'Cut into 3 cm pieces.'},{name:'Stock',quantity:250,unit:'ml'}],directions:['Preheat to 180–200°C. Add 500 g beef and 250 mL stock. Cut 2–3 cm pieces.'],equipment:['20 cm pan'],notes:'My note: use 2 kg beef next time.',sourceNotes:'From source: 180°C. 40 g protein.',macroNotes:'40 g protein. 500 g raw beef assumed.'};
 const created=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'imperial-conversion'},r);assert.equal(created.status,201);const c=await created.json();
 assert.equal(c.ingredients[0].unit,'oz');assert.equal(c.ingredients[0].quantity,17.637);assert.equal(c.ingredients[1].unit,'fl oz');
 assert.match(c.ingredients[0].note,/1.18 in/);assert.match(c.directions[0],/356–392°F/);assert.match(c.directions[0],/17.64 oz beef and 8.45 fl oz stock/);assert.match(c.directions[0],/0.79–1.18 in/);assert.equal(c.equipment[0],'7.87 in pan');assert.match(c.notes,/4.41 lb beef/);assert.match(c.sourceNotes,/356°F.*40 g protein/);assert.equal(c.macroNotes,r.macroNotes);assert.deepEqual(c.macrosPerServing,r.macrosPerServing);
 const owner=await login(req),exported=await (await req('/api/export?format=md','GET',{Cookie:owner})).text();assert.match(exported,/Source notes & serving suggestions/);assert.match(exported,/356°F/);
 const revised=await req('/api/recipes/'+c.id,'PUT',{...bot,'If-Match':'"1"'},{...base,title:'Updated'});assert.equal(revised.status,200);assert.equal((await revised.json()).sourceNotes,c.sourceNotes);
});
test('UAT interface contains optional review status, compact phone filter, separate destructive action and step timer',async()=>{
 const req=requester(localEnv()),js=await(await req('/app.js')).text(),css=await(await req('/style.css')).text();
 assert.match(js,/Link received/);assert.match(js,/Waiting for Recipe Bot/);assert.match(js,/Reading source and preparing recipe/);assert.doesNotMatch(js,/id="refresh-intakes"/);assert.match(js,/Already in your recipe book/);assert.match(js,/Filters &amp; sort/);
 assert.match(css,/filters:not\(.filters-expanded\)/);assert.match(js,/Reset checklist/);assert.match(js,/Next step/);assert.match(js,/Kitchen timer/);assert.match(js,/Source notes \/ serving suggestions/);
 assert.ok(js.indexOf('class="panel delete-zone"')>js.indexOf('class="form-actions save-actions"'));assert.match(js,/Nutrition per serving/);assert.match(js,/Photo description for accessibility/);
});

test('multi-source app flow discovers privately, selects one or all, dedupes across channels and completes per item',async()=>{
 const env=localEnv(),calls=[],original=globalThis.fetch;globalThis.fetch=async(url,opts)=>{calls.push(JSON.parse(opts.body));return new Response('ok',{status:200})};
 const req=(p,m='GET',headers={},obj)=>worker.fetch(new Request(o+p,{method:m,headers,body:obj===undefined?undefined:JSON.stringify(obj)}),env,undefined);
 try{
 const owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const loginGuest=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}),gc=loginGuest.headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0],gh={Cookie:gc,Origin:o,'Content-Type':'application/json'};
 assert.equal((await req('/api/intake/config','POST',oh,{url:'https://hooks.example.com/automations/webhook/test-intake',senderKey:'local-fictional-sender-secret'})).status,200);
 const source='https://x.com/test/status/123456789',opts=[{key:'m01-r01',title:'Buns',detail:'Video 1'},{key:'m02-r01',title:'Dip',detail:'Video 2'},{key:'m03-r01',title:'Steak bites',detail:'Video 3'}];
 const queued=await req('/api/intake','POST',gh,{url:source+'?s=20&t=test'});assert.equal(queued.status,202);let job=(await queued.json()).submission;assert.equal(job.url,source);assert.equal(calls.filter(x=>x.kind==='recipe-intake').length,1);
 const path='/api/intake/'+job.id;assert.equal((await req(path+'/claim','POST',bot,{})).status,200);
 const discover=await req(path+'/options','POST',bot,{options:opts});assert.equal(discover.status,200);let choice=(await discover.json()).submission;assert.equal(choice.status,'awaiting-selection');assert.equal(choice.options.length,3);
 assert.equal((await (await req('/api/recipes','GET',oh)).json()).recipes.length,0);
 assert.equal((await (await req('/api/intake','GET',oh)).json()).submissions.length,0);
 assert.equal((await (await req('/api/intake','GET',gh)).json()).submissions[0].options.length,3);
 assert.equal((await req(path+'/select','POST',oh,{keys:['m01-r01']})).status,403);
 assert.equal((await req(path+'/selection','GET',gh)).status,403);
 assert.equal((await req(path+'/selection','GET',bot)).status,409);
 const publish=(key,parent=job.id,src=source)=>req('/api/recipes','POST',{...bot,'Idempotency-Key':'multi:'+parent+':'+key},{...base,title:opts.find(o=>o.key===key)?.title,sourceUrl:src,sourceItemKey:key});
 assert.equal((await publish('m01-r01')).status,409);
 assert.equal((await req(path+'/select','POST',gh,{keys:['m09-r01']})).status,400);
 const selected=await req(path+'/select','POST',gh,{keys:['m01-r01','m02-r01']});assert.equal(selected.status,202);
 assert.equal(calls.filter(x=>x.kind==='recipe-intake-selection').length,1);
 const selection=(await (await req(path+'/selection','GET',bot)).json());assert.deepEqual(selection.options.map(x=>x.key),['m01-r01','m02-r01']);
 assert.equal((await req(path+'/select','POST',gh,{keys:['m01-r01','m02-r01']})).status,200);assert.equal(calls.filter(x=>x.kind==='recipe-intake-selection').length,1);
 assert.equal((await publish('m03-r01')).status,409);
 assert.equal((await publish('m01-r01',job.id,'https://x.com/test/status/999')).status,409);
 const one=await publish('m01-r01');assert.equal(one.status,201);const a=await one.json();assert.equal(a.sourceItemKey,'m01-r01');assert.equal((await (await req(path+'/selection','GET',bot)).json()).status,'processing');
 const repeated=await publish('m01-r01');assert.equal(repeated.status,200);assert.equal((await repeated.json()).id,a.id);
 const two=await publish('m02-r01');assert.equal(two.status,201);const b=await two.json();assert.notEqual(a.id,b.id);
 const complete=await(await req(path+'/selection','GET',bot)).json();assert.equal(complete.status,'completed');assert.equal(complete.recipeIds.length,2);
 const next=(await(await req('/api/intake','POST',gh,{url:source})).json()).submission;assert.notEqual(next.id,job.id);assert.equal(next.status,'awaiting-selection');assert.equal(next.options.filter(o=>o.existingRecipeId).length,2);assert.equal(calls.filter(x=>x.kind==='recipe-intake').length,1);
 assert.equal((await req('/api/intake/'+next.id+'/select','POST',gh,{keys:opts.map(o=>o.key)})).status,202);
 const pick3=await publish('m03-r01',next.id);assert.equal(pick3.status,201);const c=await pick3.json();
 const final=await (await req('/api/intake/'+next.id+'/selection','GET',bot)).json();assert.equal(final.status,'completed');assert.equal(final.recipeIds.length,3);
 const direct=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'direct-text-message-m02-r01'},{...base,title:'Different draft',sourceUrl:'https://twitter.com/test/status/123456789?t=other',sourceItemKey:'m02-r01'});assert.equal(direct.status,200);assert.equal((await direct.json()).id,b.id);
 assert.equal((await(await req('/api/recipes','GET',oh)).json()).recipes.length,3);
 assert.equal((await req('/api/recipes','POST',{...gh,'Idempotency-Key':'forge'},{...base,sourceUrl:source,sourceItemKey:'m04-r01'})).status,403);
 assert.equal((await req('/api/recipes/'+c.id,'PUT',{...gh,'If-Match':'"1"'},{...base,sourceUrl:'https://x.com/test/status/other'})).status,409);
 const allSaved=(await(await req('/api/intake','POST',gh,{url:source})).json()).submission;assert.equal(allSaved.options.filter(o=>o.existingRecipeId).length,3);assert.equal((await req('/api/intake/'+allSaved.id+'/select','POST',gh,{dismiss:true})).status,200);
 assert.equal((await(await req('/api/recipes','GET',oh)).json()).recipes.length,3);
 }finally{globalThis.fetch=original}
});
test('mixed multi-item failures are terminal, scoped and leave successful card intact',async()=>{
 const env=localEnv(),original=globalThis.fetch;globalThis.fetch=async()=>new Response('ok',{status:200});
 const req=(p,m='GET',headers={},obj)=>worker.fetch(new Request(o+p,{method:m,headers,body:obj===undefined?undefined:JSON.stringify(obj)}),env,undefined);
 try{const owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 await req('/api/intake/config','POST',oh,{url:'https://hooks.example.com/automations/webhook/test-intake',senderKey:'local-fictional-sender-secret'});
 const source='https://x.com/test/status/987654321',job=(await(await req('/api/intake','POST',oh,{url:source})).json()).submission,p='/api/intake/'+job.id;
 await req(p+'/claim','POST',bot,{});await req(p+'/options','POST',bot,{options:[{key:'m01-r01',title:'Steak'},{key:'m02-r01',title:'Dip'}]});await req(p+'/select','POST',oh,{keys:['m01-r01','m02-r01']});
 const success=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'multi:'+job.id+':m01-r01'},{...base,sourceUrl:source,sourceItemKey:'m01-r01'});assert.equal(success.status,201);
 const failed=await req(p+'/selection-failure','POST',bot,{key:'m02-r01',code:'missing-details'});assert.equal(failed.status,200);const result=(await failed.json()).submission;assert.equal(result.status,'completed');assert.match(result.detail,/Saved 1 of 2/);
 assert.equal((await req(p+'/selection-failure','POST',bot,{key:'m02-r01',code:'missing-details'})).status,200);
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'multi:'+job.id+':m02-r01'},{...base,sourceUrl:source,sourceItemKey:'m02-r01'})).status,409);
 assert.equal((await(await req('/api/recipes','GET',oh)).json()).recipes.length,1);
 }finally{globalThis.fetch=original}
});

test('multi selection UI offers one/all only for unsaved choices and shows existing items',async()=>{
 const req=requester(localEnv()),js=await(await req('/app.js')).text(),{runInNewContext}=await import('node:vm'),ctx={e:x=>String(x??'').replaceAll('<','&lt;').replaceAll('>','&gt;')};runInNewContext(js.slice(js.indexOf('function multiIntakeMarkup('),js.indexOf('function intakePanel(')),ctx);
 const options=[{key:'m01-r01',title:'Buns',detail:'Video 1'},{key:'m02-r01',title:'Dip',existingRecipeId:'old'},{key:'m03-r01',title:'Bites',inTrash:true}];
 const choice=ctx.multiIntakeMarkup({id:'example',status:'awaiting-selection',options});assert.match(choice,/Choose recipes to add/);assert.match(choice,/Select all/);assert.match(choice,/Add selected/);assert.match(choice,/data-choice-key="m01-r01"/);assert.doesNotMatch(choice,/data-choice-key="m02-r01"|data-choice-key="m03-r01"/);assert.match(choice,/Already saved/);assert.match(choice,/Archived/);
 const completed=ctx.multiIntakeMarkup({id:'example',status:'completed',options:[{...options[0],selected:true,recipeId:'new'},{...options[1],selected:true,recipeId:'old'}]});assert.match(completed,/2 of 2 processed · 2 saved/);assert.equal((completed.match(/View recipe/g)||[]).length,2);
 assert.match(js,/data-submit-choices/);assert.match(js,/api\('\/api\/intake\/'\+id\+'\/select'/);
});

test('bulk tags and favorites work for both household roles without modifying unselected data',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req);
 const g=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}),guest=g.headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0];
 const H=c=>({Cookie:c,Origin:o,'Content-Type':'application/json'});
 const make=async(k,title,tags)=>await (await req('/api/recipes','POST',{...H(owner),'Idempotency-Key':k},{...base,title,tags})).json();
 let a=await make('bulk-a','A',['beef','dinner']),b=await make('bulk-b','B',['beef']),c=await make('bulk-c','C',['lunch']);
 const get=id=>req('/api/recipes/'+id,'GET',{Cookie:owner}).then(x=>x.json());
 const bulk=(who,action,rs,tags)=>req('/api/recipes/bulk','POST',H(who),{action,recipes:rs.map(({id,revision})=>({id,revision})),...(tags?{tags}:{})});
 assert.equal((await bulk(guest,'add-tags',[a,b],['lunch'])).status,200);a=await get(a.id);b=await get(b.id);
 assert.deepEqual(a.tags,['beef','dinner','lunch']);assert.deepEqual(b.tags,['beef','lunch']);assert.deepEqual((await get(c.id)).tags,['lunch']);assert.equal((await get(c.id)).revision,c.revision);
 assert.equal((await bulk(guest,'remove-tags',[a,b],['beef'])).status,200);a=await get(a.id);b=await get(b.id);
 assert.deepEqual(a.tags,['dinner','lunch']);assert.deepEqual(b.tags,['lunch']);assert.deepEqual(a.ingredients,base.ingredients);
 assert.equal((await bulk(guest,'add-tags',[a,b],['not in catalog'])).status,409);assert.deepEqual((await get(a.id)).tags,a.tags);assert.equal((await get(b.id)).revision,b.revision);
 assert.equal((await req('/api/recipes/'+a.id+'/rating','PUT',H(guest),{rating:'disliked'})).status,200);
 assert.equal((await bulk(guest,'favorite',[a,b])).status,200);a=await get(a.id);b=await get(b.id);assert.equal(a.favorite,true);assert.equal(a.disliked,false);assert.equal(b.favorite,true);assert.equal((await get(c.id)).favorite,false);
 assert.equal((await bulk(guest,'unfavorite',[a,b])).status,200);a=await get(a.id);b=await get(b.id);assert.equal(a.favorite,false);assert.equal(b.favorite,false);
 assert.equal((await bulk(guest,'delete',[a,b])).status,403);
 assert.equal((await req('/api/recipes/bulk','POST',{...bot,Origin:o},{action:'favorite',recipes:[a]})).status,403);assert.equal((await req('/api/recipes/bulk','POST',{Cookie:owner,'Content-Type':'application/json'},{action:'favorite',recipes:[a]})).status,403);
 assert.equal((await bulk(owner,'delete',[a,{...b,revision:b.revision-1}])).status,409);assert.equal((await get(a.id)).id,a.id);assert.equal((await get(b.id)).id,b.id);
 assert.equal((await bulk(owner,'delete',[a,b])).status,200);
 let trash=(await (await req('/api/admin/deleted','GET',{Cookie:owner})).json()).recipes;assert.deepEqual(new Set(trash.map(x=>x.id)),new Set([a.id,b.id]));assert.equal((await get(c.id)).id,c.id);
 let t=trash.find(r=>r.id===a.id);assert.equal((await req('/api/admin/deleted/'+a.id+'/restore','POST',{...H(owner),'If-Match':'"'+t.revision+'"'})).status,200);assert.deepEqual((await get(a.id)).tags,a.tags);
});
test('bulk tag limit and duplicate/stale selections are atomic; UI is opt-in and owner delete gated',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),H={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const many=Array.from({length:30},(_,i)=>'tag'+i);
 const make=async(k,tags)=>await (await req('/api/recipes','POST',{...H,'Idempotency-Key':k},{...base,title:k,tags})).json();
 const a=await make('many',many),b=await make('few',['extra']);
 const selected=[a,b].map(({id,revision})=>({id,revision}));
 assert.equal((await req('/api/recipes/bulk','POST',H,{action:'add-tags',recipes:selected,tags:['extra']})).status,409);
 let result=(await (await req('/api/recipes','GET',{Cookie:owner})).json()).recipes;assert.equal(result.find(r=>r.id===a.id).tags.length,30);assert.equal(result.find(r=>r.id===b.id).revision,b.revision);
 assert.equal((await req('/api/recipes/bulk','POST',H,{action:'favorite',recipes:[selected[0],selected[0]]})).status,400);
 assert.equal((await req('/api/recipes/bulk','POST',H,{action:'favorite',recipes:[{...selected[0],revision:a.revision+1},selected[1]]})).status,409);
 assert.equal((await req('/api/recipes/bulk','POST',{}, {action:'delete',recipes:selected})).status,401);
 const app=await (await req('/app.js')).text();assert.match(app,/bulkMode:false/);assert.match(app,/Select all matching/);assert.match(app,/S\.role==='owner'\?'<button class="danger-outline" id="bulk-delete"/);assert.match(app,/S\.bulkMode\?bulkCardControl\(r\):favoriteButton\(r\)/);assert.match(app,/confirmInApp\(\{title:verb/);
});


test('compact partial nutrition on both gallery layouts preserves data, full and unknown states',async()=>{
 const req=requester(localEnv()),js=await(await req('/app.js')).text(),css=await(await req('/style.css')).text(),{runInNewContext}=await import('node:vm'),ctx={e:String,fmt:x=>x==null?'—':String(x)};
 runInNewContext(js.slice(js.indexOf('function nutritionBasisLabel('),js.indexOf('function timeSummary('))+js.slice(js.indexOf('function macroCard('),js.indexOf('function tags(')),ctx);
 const m={calories:635,protein:40,fat:50,carbs:4};
 const partial=ctx.macroCard(m,{nutritionScope:'partial',nutritionScopeNote:'Very long details should be visible only in detail.'});
 assert.match(partial,/635/);assert.match(partial,/40g/);assert.match(partial,/50g/);assert.match(partial,/4g<sup class="nutrition-marker" aria-hidden="true">\*<\/sup>/);
 assert.match(partial,/Partial nutrition — see recipe for details/);assert.doesNotMatch(partial,/Very long details/);
 const full=ctx.macroCard(m,{nutritionScope:'full'});assert.doesNotMatch(full,/nutrition-scope|nutrition-marker/);
 assert.equal(ctx.macroCard({calories:null,protein:null,fat:null,carbs:null},{nutritionScope:'unknown'}),'<p class="hint">Nutrition not available</p>');
 assert.match(js,/macroCard\(r.macrosPerServing,r\)/);assert.match(js,/Partial nutrition — not the full recipe/);assert.match(css,/\.metrics \.nutrition-scope\{grid-column:1\/-1;font-size:13px/);
});

test('recipe-added actions share a matching outlined button class and retain status and handlers',async()=>{
 const req=requester(localEnv()),js=await(await req('/app.js')).text(),css=await(await req('/style.css')).text(),{runInNewContext}=await import('node:vm');
 const ctx={e:String,URL,Date,S:{intakes:[{status:'completed',recipeId:'fixture',id:'job',url:'https://example.com/recipe'}],recipes:[{id:'fixture',title:'Example saved recipe'}],pendingReview:'job'},visibleIntakes:rows=>rows,intakeStatusNames:{completed:'Recipe added!'}};
 runInNewContext(js.slice(js.indexOf('function intakePanel('),js.indexOf('async function reviewSavedRecipe(')),ctx);
 const html=ctx.intakePanel();
 assert.match(html,/status-pill completed">Recipe added!/);
 for(const action of ['data-view-recipe','data-intake-recipe','data-ignore-review'])assert.match(html,new RegExp('class="secondary intake-action" '+action+'="'));
 assert.match(css,/\.intake-status \.intake-action\{white-space:nowrap\}/);assert.match(css,/\.secondary\{background:transparent;color:var\(--olive\);border-color:var\(--olive\)\}/);
 assert.match(css,/\.status-pill\.completed\{background:#245b38\}/);
});


test('shared Archive gives guest and bot scoped restore, never clear; original records and photos preserved',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),guest=(await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'})).headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0],H=c=>({Cookie:c,Origin:o,'Content-Type':'application/json'});
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1UAAAAASUVORK5CYII=','base64');
 const make=async(title)=>{const f=new FormData();f.append('recipe',JSON.stringify({...base,title,sourceUrl:'https://example.com/'+title,photo:{origin:'original',alt:'Test'}}));f.append('photo',new Blob([png],{type:'image/png'}),'photo.png');return (await req('/api/recipes','POST',{Authorization:bot.Authorization,'Idempotency-Key':title},f)).json()};
 const a=await make('archive-a'),b=await make('archive-b'),c=await make('archive-c');
 await req('/api/recipes/'+a.id+'/favorite','PUT',H(owner),{favorite:true});await req('/api/recipes/'+a.id+'/cooked','POST',{...H(owner),'Idempotency-Key':'archive-cook'});
 for(const r of [a,b,c])assert.equal((await req('/api/recipes/'+r.id,'DELETE',{...H(owner),'If-Match':'"1"'})).status,200);
 assert.equal((await req('/api/archive')).status,401);
 const g=await (await req('/api/archive','GET',H(guest))).json(),bb=await (await req('/api/archive','GET',bot)).json(),oo=await (await req('/api/archive','GET',H(owner))).json();
 assert.equal(g.recipes.length,3);assert.equal(g.canClear,false);assert.equal(bb.canClear,false);assert.equal(oo.canClear,true);
 const gr=g.recipes.find(r=>r.id===a.id),br=bb.recipes.find(r=>r.id===a.id);assert.equal(br.title,a.title);assert.ok(br.archivedAt);assert.equal(br.photo,undefined);assert.equal(br.notes,undefined);assert.equal(br.sourceUrl,a.sourceUrl);
 assert.deepEqual(Buffer.from(await (await req(gr.photo.url,'GET',H(guest))).arrayBuffer()),png);assert.equal((await req(gr.photo.url,'GET',bot)).status,403);
 assert.equal((await req('/api/archive/'+a.id,'DELETE',{...H(guest),'If-Match':'"2"'})).status,403);assert.equal((await req('/api/archive/'+a.id,'DELETE',{...bot,'If-Match':'"2"'})).status,403);
 for(const h of [H(guest),bot])assert.equal((await req('/api/archive/clear','POST',h,{recipes:[{id:a.id,revision:2}]})).status,403);
 assert.equal((await req('/api/archive/'+a.id+'/restore','POST',{...H(guest),'If-Match':'"1"'})).status,412);
 let restored=await req('/api/archive/'+a.id+'/restore','POST',{...H(guest),'If-Match':'"2"'});assert.equal(restored.status,200);let ar=await restored.json();assert.equal(ar.id,a.id);assert.equal(ar.favorite,true);assert.equal(ar.timesCooked,1);assert.equal(ar.revision,3);assert.deepEqual(Buffer.from(await(await req(ar.photo.url,'GET',H(guest))).arrayBuffer()),png);
 restored=await req('/api/archive/'+b.id+'/restore','POST',{...bot,'If-Match':'"2"'});assert.equal(restored.status,200);assert.equal((await restored.json()).id,b.id);
 assert.equal((await req('/api/archive/'+b.id+'/restore','POST',{...bot,'If-Match':'"2"'})).status,404);
 // Active recipes are never cleared even when included in an owner request.
 assert.equal((await req('/api/archive/clear','POST',H(owner),{recipes:[{id:c.id,revision:2},{id:a.id,revision:3}]})).status,409);
 assert.equal((await (await req('/api/archive','GET',H(owner))).json()).recipes.length,1);
 assert.equal((await req('/api/archive/clear','POST',H(owner),{recipes:[{id:c.id,revision:2}]})).status,200);
 assert.equal((await(await req('/api/recipes','GET',H(owner))).json()).recipes.length,2);assert.equal(env.objects.size,2);
});
test('archive expires exactly at cutoff and maintenance key can only purge expired; intentional conflict skips support',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),H={Cookie:owner,Origin:o,'Content-Type':'application/json'},maint={Authorization:'Bearer local-expiry-only'};
 const create=async(k)=> (await req('/api/recipes','POST',{...bot,'Idempotency-Key':k},{...base,title:k,sourceUrl:'https://example.com/'+k})).json();
 const a=await create('expire'),b=await create('fresh'),c=await create('active');
 for(const r of [a,b])assert.equal((await req('/api/recipes/'+r.id,'DELETE',{...H,'If-Match':'"1"'})).status,200);
 await env.DB.prepare('UPDATE recipes SET deleted_at=? WHERE id=?').bind(new Date(Date.now()-30*86400000-1000).toISOString(),a.id).run();
 assert.equal((await req('/api/archive/'+a.id+'/restore','POST',{...bot,'If-Match':'"2"'})).status,404);
 assert.equal((await req('/api/archive/maintenance','POST',bot)).status,401);assert.equal((await req('/api/archive/maintenance','POST',H)).status,401);
 assert.equal((await req('/api/recipes','GET',maint)).status,401);assert.equal((await req('/api/archive','GET',maint)).status,401);
 const before=await (await req('/api/archive/maintenance','GET',maint)).json();assert.equal(before.expired,1);
 const cleaned=await (await req('/api/archive/maintenance','POST',maint)).json();assert.equal(cleaned.purged,1);assert.equal(cleaned.expiredRemaining,0);assert.equal(cleaned.pendingPhotos,0);
 assert.equal((await (await req('/api/archive','GET',H)).json()).recipes[0].id,b.id);assert.equal((await (await req('/api/recipes','GET',H)).json()).recipes[0].id,c.id);
 const failure=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'archived-retry'},{...base,title:'fresh',sourceUrl:b.sourceUrl});assert.equal(failure.status,409);assert.match((await failure.json()).error,/Archive/);
 assert.equal((await (await req('/api/support/inbox','GET',{Authorization:'Bearer local-support-only'})).json()).failures.length,0);
});


test('dedicated Archive route renders shared settings button and list page with back navigation',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),guest=(await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'})).headers.getSetCookie().find(x=>x.startsWith('recipe_session=')).split(';')[0];
 for(const h of [{},{Cookie:owner},{Cookie:guest}]){const r=await req('/settings/archive','GET',h);assert.equal(r.status,200);assert.match(await r.text(),/Recipe Book/)}
 assert.equal((await req('/api/archive')).status,401);
 const js=await(await req('/app.js')).text(),{runInNewContext}=await import('node:vm'),ctx={S:{role:'guest'}};
 runInNewContext(js.slice(js.indexOf('function archiveSettings('),js.indexOf('async function renderArchive(')),ctx);
 const settings=ctx.archiveSettings(),page=ctx.archivePageMarkup();assert.match(settings,/Open Archive/);assert.match(settings,/30 days/);assert.doesNotMatch(settings,/deleted-list|permanently clear/);assert.match(page,/id="back-archive"/);assert.match(page,/id="deleted-list"/);assert.doesNotMatch(page,/Only you can permanently clear/);
 ctx.S.role='owner';assert.match(ctx.archiveSettings(),/permanently clear archived recipes/);assert.match(ctx.archivePageMarkup(),/Only you can permanently clear/);
 assert.match(js,/setRoute\('\/settings\/archive'\);setView\('archive',archivePageMarkup\(\)\)/);
 assert.match(js,/el\('#open-archive',renderArchive\)/);assert.match(js,/el\('#back-archive',renderSettings\)/);
 assert.match(js,/location.pathname==='\/settings\/archive'\?await renderArchive\(\)/);assert.match(js,/location.pathname==='\/settings\/archive'\?renderArchive\(\)/);
});

test('button hierarchy, accessible warning colors and shared favicon logo',async()=>{
 const req=requester(localEnv()),js=await(await req('/app.js')).text(),css=await(await req('/style.css')).text(),html=await(await req('/')).text();
 assert.match(css,/\.primary,\.secondary,\.ghost,\.danger-outline,\.danger\{border:1px solid transparent;min-height:44px;min-width:44px/);
 assert.match(css,/\.primary\{background:#245b38;color:#fff\}/);
 assert.match(css,/\.secondary\{background:transparent;color:var\(--olive\);border-color:var\(--olive\)\}/);
 assert.match(css,/\.ghost\{background:transparent;color:var\(--ink\)\}/);
 assert.match(css,/\.danger-outline\{background:transparent;color:var\(--danger-ink\);border-color:var\(--danger-ink\)\}/);
 assert.match(css,/--danger-ink:#ffaaa5/);
 assert.match(js,/danger-outline" id="bulk-delete"/);assert.match(js,/danger-outline" id="delete"/);
 assert.match(js,/danger-outline" data-permanent=/);assert.match(js,/danger-outline" id="clear-archive"/);
 assert.match(js,/danger-outline tag-remove/);assert.match(js,/id="disconnect-bot" class="danger-outline"/);
 assert.match(js,/action:'Disconnect',danger:true/);assert.match(js,/danger\?'danger':'primary'/);
 assert.match(js,/class="ghost" data-cancel/);assert.match(js,/class="ghost" id="share-close"/);
 assert.doesNotMatch(css,/min-height:34px|\.rating-card \.rating-button\{width:42px|\.view-toggle \.tag\{min-height:42px/);
 assert.match(html,/<img class="brand-logo" src="\/icon\.svg\?v=[a-f0-9]+" width="45" height="45" alt="" aria-hidden="true">/);
 assert.match(html,/href="\/icon\.svg\?v=[a-f0-9]+"/);assert.match(css,/\.brand-logo\{display:block;width:45px;height:45px;flex:none;object-fit:contain\}/);
 const luminance=hex=>{const a=hex.match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*a[0]+.7152*a[1]+.0722*a[2]};
 for(const [fg,bg] of [['ffffff','245b38'],['324d35','fffdf7'],['b8d7b9','373a3d'],['922b2b','fffdf7'],['ffaaa5','373a3d'],['ffffff','922b2b']]){const a=luminance(fg),b=luminance(bg);assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5)}
});

test('Recipe Book branding matches all install surfaces',async()=>{
 const req=requester(localEnv()),html=await(await req('/')).text(),js=await(await req('/app.js')).text();
 const manifest=await(await req('/manifest.webmanifest')).json(),svg=await(await req('/icon.svg')).text();
 assert.match(html,/<title>Recipe Book<\/title>/);assert.match(html,/name="apple-mobile-web-app-title" content="Recipe Book"/);
 assert.match(js,/RECIPE BOOK/);
 assert.equal(manifest.id,'/');assert.equal(manifest.name,'Recipe Book');assert.equal(manifest.short_name,'Recipe Book');
 assert.match(svg,/id="recipe-mark"/);assert.doesNotMatch(svg,/M205 187h65/);assert.doesNotMatch(svg,/<text\b/);
 for(const [path,size] of [['/apple-touch-icon.png',180],['/icon-192.png',192],['/icon-512.png',512]]){const r=await req(path),b=Buffer.from(await r.arrayBuffer());assert.equal(r.status,200);assert.equal(b.readUInt32BE(16),size);assert.equal(b.readUInt32BE(20),size)}
 const ico=Buffer.from(await(await req('/favicon.ico')).arrayBuffer());assert.equal(ico.readUInt16LE(4),3);
});

test('verified scoped backup and owner-only ZIP restore preserve recipe identity, metadata, files and ownership',async()=>{
 const source=localEnv(),request=requester(source),owner=await login(request),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
 const guestLogin=await request('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}),guest=guestLogin.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),gh={Cookie:guest,Origin:o};
 const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1UAAAAASUVORK5CYII=','base64'));
 const f=new FormData();f.append('recipe',JSON.stringify({...base,title:'Guest card',passiveMinutes:45,passiveTimeNote:'Chill 45 minutes.',nutritionBasis:'estimated',photo:{origin:'personal',alt:'A serving suggestion'}}));f.append('photo',new Blob([png],{type:'image/png'}),'food.png');
 const g=await(await request('/api/recipes','POST',{...gh,'Idempotency-Key':'owned-by-guest'},f)).json();
 assert.equal((await request('/api/recipes/'+g.id+'/favorite','PUT',oh,{favorite:true})).status,200);
 assert.equal((await request('/api/recipes/'+g.id+'/cooked','POST',{...oh,'Idempotency-Key':'cook-for-guest'})).status,200);
 const archived=await(await request('/api/recipes','POST',{...oh,'Idempotency-Key':'archived'},{...base,title:'Archived Card'})).json();
 assert.equal((await request('/api/recipes/'+archived.id+'/rating','PUT',oh,{rating:'disliked'})).status,200);
 assert.equal((await request('/api/recipes/'+archived.id,'DELETE',{...oh,'If-Match':'"1"'})).status,200);
 const multi=await(await request('/api/recipes','POST',{...bot,'Idempotency-Key':'multi-direct'}, {...base,title:'Multi Card',sourceUrl:'https://x.com/public/status/1',sourceItemKey:'m01-r01'})).json();
 assert.ok(multi.id);source.db.exec("INSERT OR IGNORE INTO tag_catalog VALUES ('unused tag'); INSERT INTO deleted_recipe_keys VALUES ('cleared-key')");
 const backupAuth={Authorization:'Bearer local-backup-read-only'};
 for(const p of ['/api/recipes','/api/session','/api/export','/api/archive','/api/intake/config','/api/admin/restore'])assert.equal((await request(p,'GET',backupAuth)).status,401);
 assert.equal((await request('/api/backup','POST',backupAuth)).status,405);
 assert.equal((await request('/api/backup','GET',bot)).status,401);
 assert.equal((await request('/api/backup','GET',gh)).status,401);
 const response=await request('/api/backup','GET',backupAuth);assert.equal(response.status,200);const zip=new Uint8Array(await response.arrayBuffer());
 assert.ok(!Buffer.from(zip).includes(Buffer.from('local-backup-read-only')));
 const expected=await(await request('/api/export?format=json','GET',oh)).json();
 const savedGuest=expected.recipes.find(x=>x.id===g.id);assert.equal(savedGuest.passiveMinutes,45);assert.equal(savedGuest.passiveTimeNote,'Chill 45 minutes.');assert.equal(savedGuest.nutritionBasis,'estimated');
 const target=localEnv(),r=requester(target),c=await login(r);
 const raw=(path,headers={},body=zip,env=target)=>worker.fetch(new Request(o+path,{method:'POST',headers:{Origin:o,'Content-Type':'application/zip',...headers},body}),env,{waitUntil:p=>p.catch(()=>{})});
 const validate='/api/admin/restore?mode=validate',apply='/api/admin/restore?mode=apply';
 const targetGuest=await r('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}); const guestCookie=targetGuest.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
 assert.equal((await raw(validate,{Cookie:guestCookie})).status,403);
 assert.equal((await raw(validate,bot)).status,403);
 assert.equal((await raw(validate,backupAuth)).status,401);
 assert.equal((await raw(validate,{Cookie:c,Origin:'https://other.test'})).status,403);
 const checked=await raw(validate,{Cookie:c}),v=await checked.json();assert.equal(checked.status,200,JSON.stringify(v));assert.equal(v.canRestore,true);assert.equal(v.active,2);assert.equal(v.archived,1);assert.equal(v.photos,1);assert.equal(v.cookEvents,1);assert.equal(v.ownershipPreserved,true);
 assert.equal(target.objects.size,0);assert.equal(target.db.prepare('SELECT COUNT(*) AS c FROM recipes').get().c,0);
 assert.equal((await raw(apply,{Cookie:c})).status,428);
 const corrupt=zip.slice();corrupt[50]^=1;
 assert.equal((await raw(validate,{Cookie:c},corrupt)).status,400);
 assert.equal((await raw(apply,{Cookie:c,'X-Restore-Confirm':v.validationDigest},corrupt)).status,400);
 const restored=await raw(apply,{Cookie:c,'X-Restore-Confirm':v.validationDigest}),result=await restored.json();assert.equal(restored.status,201,JSON.stringify(result));
 const actual=await(await r('/api/export?format=json','GET',{Cookie:c})).json();
 for(const k of ['recipes','archive','cookEvents','tags'])assert.deepEqual(actual[k],expected[k],k);
 assert.equal(target.objects.size,1);
 assert.deepEqual(new Uint8Array(await(await r('/api/photos/'+g.id,'GET',{Cookie:c})).arrayBuffer()),png);
 const reguest=await r('/api/login','POST',{Origin:o,'Content-Type':'application/json',Cookie:guest},{pin:'123456'});const gc=reguest.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
 assert.equal((await(await r('/api/recipes/'+g.id,'GET',{Cookie:gc})).json()).canDelete,true);
 assert.equal((await(await r('/api/recipes/'+g.id,'GET',{Cookie:guestCookie})).json()).canDelete,false);
 assert.equal((await raw(apply,{Cookie:c,'X-Restore-Confirm':v.validationDigest})).status,409);
 const repeated=await r('/api/recipes','POST',{...bot,'Idempotency-Key':'another-key'}, {...base,title:'Multi Card again',sourceUrl:'https://x.com/public/status/1',sourceItemKey:'m01-r01'});assert.equal(repeated.status,200);assert.equal((await repeated.json()).id,multi.id);
 assert.equal((await r('/api/recipes','POST',{...bot,'Idempotency-Key':'cleared-key'},base)).status,409);
 // Stage a photo, allow a concurrent recipe insertion, then ensure apply rejects
 // and the staged photo is cleaned without modifying the concurrent record.
 const race=localEnv(),rr=requester(race),rc=await login(rr);const rp=await raw(validate,{Cookie:rc},zip,race),rv=await rp.json();assert.equal(rv.canRestore,true);
 const originalPut=race.BUCKET.put;let injected=false;
 race.BUCKET.put=async(...a)=>{await originalPut(...a);if(!injected){injected=true;const q=await rr('/api/recipes','POST',{Cookie:rc,Origin:o,'Content-Type':'application/json','Idempotency-Key':'concurrent'}, {...base,title:'Concurrent'});assert.equal(q.status,201)}};
 assert.equal((await raw(apply,{Cookie:rc,'X-Restore-Confirm':rv.validationDigest},zip,race)).status,409);
 assert.equal(race.db.prepare('SELECT COUNT(*) AS c FROM recipes').get().c,1);assert.equal(race.objects.size,0);assert.equal((await(await rr('/api/recipes','GET',{Cookie:rc})).json()).recipes[0].title,'Concurrent');
});

test('legacy restore supports original ZIPs and rejects invalid schemas, relationships and paths',async()=>{
 const source=localEnv(),req=requester(source),c=await login(req),oh={Cookie:c,Origin:o,'Content-Type':'application/json'};
 const rec=await(await req('/api/recipes','POST',{...oh,'Idempotency-Key':'legacy'},base)).json();
 const rawData=await(await req('/api/export?format=json','GET',oh)).json();
 for(const r of rawData.recipes){delete r.passiveMinutes;delete r.passiveTimeNote;delete r.nutritionBasis;}
 const {zipStream}=await import('../dist/server/index.js');
 const zipFor=async(data,extras=[])=>new Uint8Array(await new Response(zipStream([['recipes.json',JSON.stringify(data)],['recipes.md','# Legacy backup'],...extras])).arrayBuffer());
 const target=localEnv(),r=requester(target),cookie=await login(r);
 const raw=async(mode,data,headers={},extras=[])=>worker.fetch(new Request(o+'/api/admin/restore?mode='+mode,{method:'POST',headers:{Cookie:cookie,Origin:o,'Content-Type':'application/zip',...headers},body:await zipFor(data,extras)}),target);
 for(const bad of [{...rawData,schemaVersion:999},{...rawData,recipes:[rec,rec]},{...rawData,cookEvents:[{eventId:'invalid-reference',recipeId:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',cookedAt:rawData.exportedAt}]},{...rawData,recipes:[{...rawData.recipes[0],favorite:true,disliked:true}]}])assert.equal((await raw('validate',bad)).status,400);
 assert.equal((await raw('validate',rawData,{},[['../evil','no']])).status,400);
 assert.equal((await raw('validate',rawData,{},[['recipes.md','duplicate']])).status,400);
 assert.equal((await raw('validate',rawData,{},[['photos/'+rec.id+'.png','unreferenced']])).status,400);
 const response=await raw('validate',rawData),v=await response.json();assert.equal(response.status,200,JSON.stringify(v));assert.equal(v.ownershipPreserved,false);
 // A pending request in an otherwise empty destination also blocks restore.
 target.db.prepare("INSERT INTO recipe_intake(id,source_url,actor,status,submitted_at,updated_at) VALUES(?,?,?,?,?,?)").run(crypto.randomUUID(),'https://x.com/public/status/2','owner','queued',rawData.exportedAt,rawData.exportedAt);
 assert.equal((await raw('apply',rawData,{'X-Restore-Confirm':v.validationDigest})).status,409);
 // awaiting-selection is persisted as processing with options and no selection.
 target.db.exec("UPDATE recipe_intake SET status='processing',options_json='[]',selection_json=NULL");
 const stillBlocked=await(await raw('validate',rawData)).json();assert.equal(stillBlocked.canRestore,false);
 assert.equal((await raw('apply',rawData,{'X-Restore-Confirm':v.validationDigest})).status,409);
 target.db.exec('DELETE FROM recipe_intake');
 const done=await raw('apply',rawData,{'X-Restore-Confirm':v.validationDigest});assert.equal(done.status,201,await done.text());assert.equal(target.db.prepare('SELECT created_by FROM recipes WHERE id=?').get(rec.id).created_by,'owner');
});

test('restore transaction uses bounded batch chunks for 120 recipes and keeps archived expiry semantics',async()=>{
 const env=localEnv(),req=requester(env),cookie=await login(req),oh={Cookie:cookie,Origin:o,'Content-Type':'application/json'};
 const ids=[];for(let i=0;i<120;i++){
  const r=await req('/api/recipes','POST',{...oh,'Idempotency-Key':'batch-'+i},{...base,title:'Recipe '+i,notes:'x'.repeat(5000)});assert.equal(r.status,201);ids.push((await r.json()).id);
 }
 for(const id of ids.slice(0,20))assert.equal((await req('/api/recipes/'+id+'/cooked','POST',{...oh,'Idempotency-Key':'batch-cook-'+id})).status,200);
 for(const id of ids.slice(10,15))assert.equal((await req('/api/recipes/'+id,'DELETE',{...oh,'If-Match':'"1"'})).status,200);
 const zip=new Uint8Array(await(await req('/api/backup','GET',{Authorization:'Bearer local-backup-read-only'})).arrayBuffer());
 assert.ok(zip.length>400000);
 const target=localEnv(),r=requester(target),c=await login(r);
 const raw=(mode,headers={})=>worker.fetch(new Request(o+'/api/admin/restore?mode='+mode,{method:'POST',headers:{Cookie:c,Origin:o,'Content-Type':'application/zip',...headers},body:zip}),target);
 const validate=await raw('validate'),verified=await validate.json();assert.equal(validate.status,200,JSON.stringify(verified));assert.equal(verified.active,115);assert.equal(verified.archived,5);assert.equal(verified.cookEvents,20);
 let statements=0;const originalBatch=target.DB.batch;target.DB.batch=async(items)=>{statements=items.length;return originalBatch(items)};
 const restore=await raw('apply',{'X-Restore-Confirm':verified.validationDigest});assert.equal(restore.status,201,await restore.text());assert.ok(statements<20,'bounded DB statements, got '+statements);
 assert.deepEqual(target.db.prepare('SELECT id,revision,deleted_at FROM recipes ORDER BY id').all(),env.db.prepare('SELECT id,revision,deleted_at FROM recipes ORDER BY id').all());
 const originalExport=(await(await req('/api/export?format=json','GET',oh)).json()),restoredExport=(await(await r('/api/export?format=json','GET',{Cookie:c})).json());for(const k of ['recipes','archive','cookEvents','tags'])assert.deepEqual(restoredExport[k],originalExport[k]);
 const {zipStream}=await import('../dist/server/index.js');
 const old=(await(await req('/api/export?format=json','GET',oh)).json());const expiredId=old.archive[0].id,v=old.archive[0],t=new Date(Date.now()-31*86400000).toISOString();v.archivedAt=v.deletedAt=v.updatedAt=t;v.createdAt=new Date(Date.now()-40*86400000).toISOString();v.expiresAt=new Date(Date.parse(t)+30*86400000).toISOString();old.cookEvents=old.cookEvents.filter(x=>x.recipeId!==expiredId);v.timesCooked=0;v.lastCookedAt=null;old.recentlyDeleted=old.archive;
 const oldZip=new Uint8Array(await new Response(zipStream([['recipes.json',JSON.stringify(old)],['recipes.md','# legacy archive']])).arrayBuffer());
 const second=localEnv(),r2=requester(second),c2=await login(r2);const oldRaw=(mode,headers={})=>worker.fetch(new Request(o+'/api/admin/restore?mode='+mode,{method:'POST',headers:{Cookie:c2,Origin:o,'Content-Type':'application/zip',...headers},body:oldZip}),second);
 const oldCheck=await(await oldRaw('validate')).json();assert.equal(oldCheck.expiredSkipped,1,JSON.stringify(oldCheck));assert.equal(oldCheck.archived,4);assert.equal((await oldRaw('apply',{'X-Restore-Confirm':oldCheck.validationDigest})).status,201);
 assert.equal(second.db.prepare('SELECT COUNT(*) AS n FROM recipes WHERE id=?').get(expiredId).n,0)
});

test('webhook egress is pinned by the runtime, rejects other URLs and becomes disabled on pin change',async()=>{
 const env=localEnv(),req=requester(env),owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'},url=env.INTAKE_WEBHOOK_URL,senderKey='local-only-fixture-sender-secret';
 delete env.INTAKE_WEBHOOK_URL;
 assert.equal((await req('/api/intake/config','POST',oh,{url,senderKey})).status,503);
 env.INTAKE_WEBHOOK_URL=url;
 for(const bad of [url+'-other',url+'?x=1',url+'#fragment','https://127.0.0.1/routine','https://hooks.example.com:444/automations/webhook/test-intake','https://user@hooks.example.com/automations/webhook/test-intake']){
   assert.equal((await req('/api/intake/config','POST',oh,{url:bad,senderKey})).status,400);
 }
 assert.equal((await req('/api/intake/config','POST',oh,{url,senderKey})).status,200);
 env.INTAKE_WEBHOOK_URL='https://other.example.com/intake';
 assert.equal((await(await req('/api/intake/config','GET',oh)).json()).configured,false);
 assert.equal((await req('/api/intake','POST',oh,{url:'https://food.example.com/recipe'})).status,503);
 assert.equal((await req('/api/import','POST',oh,{url:'https://food.example.com/recipe'})).status,410);
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'manual-still-works'},base)).status,201);
});

test('optional waiting time and nutrition basis survive API, update, export and legacy reads',async()=>{
 const env=localEnv(),req=requester(env);
 let res=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'passive-test'},{...base,passiveMinutes:2880,passiveTimeNote:'Chill 2–3 days.',nutritionBasis:'estimated'});
 assert.equal(res.status,201);let r=await res.json();assert.equal(r.passiveMinutes,2880);assert.equal(r.totalMinutes,2895);assert.equal(r.nutritionBasis,'estimated');assert.equal(r.passiveTimeNote,'Chill 2–3 days.');
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'negative-rest'},{...base,passiveMinutes:-1})).status,400);
 assert.equal((await req('/api/recipes','POST',{...bot,'Idempotency-Key':'wrong-basis'},{...base,nutritionBasis:'invented'})).status,400);
 res=await req('/api/recipes/'+r.id,'PUT',{...bot,'If-Match':'"1"'},{...base,passiveMinutes:120,passiveTimeNote:'Freeze 2 hours.',nutritionBasis:'source'});assert.equal(res.status,200);r=await res.json();assert.equal(r.totalMinutes,135);assert.equal(r.nutritionBasis,'source');
 res=await req('/api/recipes','POST',{...bot,'Idempotency-Key':'legacy-time'},{...base,macroNotes:'Estimated from ingredient amounts.'});r=await res.json();assert.equal(r.passiveMinutes,0);assert.equal(r.totalMinutes,15);assert.equal(r.nutritionBasis,'estimated');
});
test('serving scaler never scales repeated grouped quantities twice',async()=>{
 const js=await(await requester(localEnv())('/app.js')).text(),{runInNewContext}=await import('node:vm'),ctx={};runInNewContext(js.slice(js.indexOf('const fmt='),js.indexOf('function el(')),ctx);
 const r={servings:1,ingredients:[{name:'Cream',unit:'cup',quantity:1,group:'Filling'},{name:'Cream',unit:'cup',quantity:2,group:'Topping'}]};
 assert.equal(ctx.scaledDirection('Add 1 cup cream to filling and 2 cups cream to topping.',r,2),'Add 2 cup cream to filling and 4 cups cream to topping.');
 assert.equal(ctx.humanTime(2880),'2 days');assert.match(ctx.timeSummary({...r,prepMinutes:5,cookMinutes:10,passiveMinutes:60,totalMinutes:75}),/Rest\/chill 1 hr.*Elapsed at least 1 hr 15 min/);
});

test('serving-suggestion photo has independent explicit label and AI origin is always shown',async()=>{
 const js=await(await requester(localEnv())('/app.js')).text(),{runInNewContext}=await import('node:vm'),ctx={e:String};runInNewContext(js.slice(js.indexOf('function photo('),js.indexOf('function macroCard(')),ctx);
 assert.match(ctx.photo({photo:{url:'/image',origin:'original',alt:'Burger (serving suggestion)'}}),/Serving suggestion/);
 assert.doesNotMatch(ctx.photo({photo:{url:'/image',origin:'original',alt:'A plain bun'}}),/Serving suggestion|AI-generated/);
 const output=ctx.photo({photo:{url:'/image',origin:'ai',alt:'Serving suggestion: assembled burger'}});assert.match(output,/AI-generated/);assert.match(output,/Serving suggestion/);
 assert.match(ctx.photo({photo:{url:'/image',origin:'ai',alt:'Plain bun'}}),/AI-generated/);
});

test('Guest remains unchanged, obsolete importer is unavailable and support reports coalesce across household devices',async()=>{
 const env=localEnv(),calls=[],oldFetch=globalThis.fetch,oldError=console.error;
 globalThis.fetch=async(url,opts)=>{calls.push(JSON.parse(opts.body));return new Response('ok',{status:200})};
 console.error=()=>{};
 const req=(p,m='GET',headers={},obj)=>worker.fetch(new Request(o+p,{method:m,headers,body:obj===undefined?undefined:JSON.stringify(obj)}),env);
 try{
  const owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
  const g=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'});
  assert.equal((await g.json()).role,'guest');const gh={Cookie:g.headers.getSetCookie().find(v=>v.startsWith('recipe_session=')).split(';')[0],Origin:o,'Content-Type':'application/json'};
  assert.equal((await req('/api/intake/config','POST',oh,{url:'https://hooks.example.com/automations/webhook/test-intake',senderKey:'local-only-fixture-sender-secret'})).status,200);
  assert.equal((await req('/api/import','POST',gh,{url:'https://food.example.com/unused'})).status,410);assert.equal(calls.length,0);
  assert.equal((await req('/api/recipes','GET',gh)).status,200);
  const mkReport=()=>({id:crypto.randomUUID(),operation:'create',failureType:'unexpected-response',status:500});
  const reports=await Promise.all(Array.from({length:16},(_,i)=>req('/api/support/save-failure','POST',i%2?oh:gh,mkReport())));
  assert.ok(reports.every(r=>r.status===200));
  const responses=await Promise.all(reports.map(r=>r.json()));assert.equal(responses.filter(r=>r.coalesced).length,15);
  assert.equal(calls.filter(x=>x.kind==='recipe-failure').length,1);
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM recipe_support_failures').get().n,1);
  assert.equal((await req('/api/support/save-failure','POST',{},mkReport())).status,401);
  const edit=await req('/api/support/save-failure','POST',gh,{...mkReport(),operation:'edit'});assert.equal(edit.status,200);
  assert.equal(calls.filter(x=>x.kind==='recipe-failure').length,2);
  // Expired buckets admit a fresh report; no permanent lockout or PIN changes.
  env.db.exec("UPDATE attempts SET expires_at=0 WHERE key LIKE 'client-support:%'");
  assert.equal((await req('/api/support/save-failure','POST',gh,mkReport())).status,200);assert.equal(calls.filter(x=>x.kind==='recipe-failure').length,3);
  assert.equal((await req('/api/intake','POST',gh,{url:'https://food.example.com/new'})).status,202);
 }finally{globalThis.fetch=oldFetch;console.error=oldError}
});

test('Intake atomically checks actor, household and pending limits; mixed URL/photo reservations preserve guest access',async()=>{
 const env=localEnv(),calls=[],oldFetch=globalThis.fetch;
 globalThis.fetch=async(url,opts)=>{calls.push(JSON.parse(opts.body));return new Response('ok',{status:200})};
 const req=(p,m='GET',headers={},obj)=>worker.fetch(new Request(o+p,{method:m,headers,body:obj===undefined?undefined:obj instanceof FormData?obj:JSON.stringify(obj)}),env);
 try{
  const owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
  const g=await req('/api/login','POST',{Origin:o,'Content-Type':'application/json'},{pin:'123456'}),gh={Cookie:g.headers.getSetCookie().find(v=>v.startsWith('recipe_session=')).split(';')[0],Origin:o,'Content-Type':'application/json'};
  assert.equal((await req('/api/intake/config','POST',oh,{url:'https://hooks.example.com/automations/webhook/test-intake',senderKey:'local-only-fixture-sender-secret'})).status,200);
  let burst=await Promise.all(Array.from({length:14},(_,i)=>req('/api/intake','POST',gh,{url:'https://food.example.com/burst-'+i})));
  assert.equal(burst.filter(r=>r.status===202).length,8);assert.equal(burst.filter(r=>r.status===429).length,6);
  const ownerBurst=await Promise.all(Array.from({length:8},(_,i)=>req('/api/intake','POST',oh,{url:'https://food.example.com/owner-'+i})));
  assert.equal(ownerBurst.filter(r=>r.status===202).length,4);assert.equal(ownerBurst.filter(r=>r.status===429).length,4);
  assert.equal(calls.filter(x=>x.kind==='recipe-intake').length,12);
  // Simulate completed jobs and previous authorized uploads across multiple devices.
  // Current actor is below 8 but global household count is 40.
  env.db.exec("UPDATE recipe_intake SET status='completed',actor='other-device'");
  const stamp=new Date().toISOString(),ins=env.db.prepare("INSERT INTO recipe_intake(id,source_url,actor,status,submitted_at,updated_at) VALUES(?,?,?,'completed',?,?)");
  for(let i=0;i<28;i++)ins.run(crypto.randomUUID(),'https://food.example.com/historical-'+i,'other-device-'+i,stamp,stamp);
  assert.equal((await req('/api/intake','POST',gh,{url:'https://food.example.com/over-global'})).status,429);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jM1UAAAAASUVORK5CYII=','base64');
  const form=()=>{const f=new FormData();f.append('photos',new Blob([png],{type:'image/png'}),'fixture.png');return f};
  const ph={Cookie:gh.Cookie,Origin:o};assert.equal((await req('/api/intake/photo','POST',ph,form())).status,429);assert.equal(env.objects.size,0);
  env.db.exec("UPDATE recipe_intake SET submitted_at='2020-01-01T00:00:00.000Z'");
  assert.equal((await req('/api/intake/photo','POST',ph,form())).status,202);assert.equal(env.objects.size,1);
  assert.equal((await req('/api/intake','POST',gh,{url:'https://food.example.com/next'})).status,202);
 }finally{globalThis.fetch=oldFetch}
});

test('Repeated server failures retain durable evidence without repeatedly waking support',async()=>{
 const env=localEnv(),calls=[],oldFetch=globalThis.fetch,oldError=console.error;
 globalThis.fetch=async(url,opts)=>{calls.push(JSON.parse(opts.body));return new Response('ok',{status:200})};console.error=()=>{};
 const req=(p,m='GET',headers={},obj)=>worker.fetch(new Request(o+p,{method:m,headers,body:obj===undefined?undefined:JSON.stringify(obj)}),env);
 try{
  const owner=await login(req),oh={Cookie:owner,Origin:o,'Content-Type':'application/json'};
  await req('/api/intake/config','POST',oh,{url:'https://hooks.example.com/automations/webhook/test-intake',senderKey:'local-only-fixture-sender-secret'});
  const recipe=await(await req('/api/recipes','POST',{...oh,'Idempotency-Key':'server-fixture'},base)).json();
  for(let i=0;i<5;i++)assert.equal((await req('/api/recipes/'+recipe.id,'PUT',{...oh,'If-Match':'"999"'},base)).status,412);
  assert.equal(calls.filter(x=>x.kind==='recipe-failure').length,1);
  assert.equal(env.db.prepare('SELECT COUNT(*) AS n FROM recipe_support_failures').get().n,5);
  env.db.exec("UPDATE attempts SET expires_at=0 WHERE key LIKE 'server-support-alert:%'");
  assert.equal((await req('/api/recipes/'+recipe.id,'PUT',{...oh,'If-Match':'"999"'},base)).status,412);
  assert.equal(calls.filter(x=>x.kind==='recipe-failure').length,2);
 }finally{globalThis.fetch=oldFetch;console.error=oldError}
});
