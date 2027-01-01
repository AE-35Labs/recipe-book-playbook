const enc=new TextEncoder(), dec=new TextDecoder();
const MIME={'index.html':'text/html; charset=utf-8','style.css':'text/css; charset=utf-8','app.js':'text/javascript; charset=utf-8','sw.js':'text/javascript; charset=utf-8','manifest.webmanifest':'application/manifest+json','icon.svg':'image/svg+xml','favicon.ico':'image/x-icon','apple-touch-icon.png':'image/png','icon-192.png':'image/png','icon-512.png':'image/png'};
const SEC={'X-Robots-Tag':'noindex, nofollow, noarchive','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"};
const UNITS=new Set(['','each','tsp','tbsp','cup','fl oz','oz','lb','pt','qt','gal','pinch','dash','clove','slice','can','package','to taste','not specified','as needed']);
const MAX_IMAGE=10*1024*1024, MAX_JSON=256*1024, DAY=86400000;
class HttpError extends Error{constructor(status,message){super(message);this.status=status}}
function fail(s,m){throw new HttpError(s,m)}
function json(value,status=200,headers={}){return new Response(JSON.stringify(value),{status,headers:{...SEC,'Content-Type':'application/json','Cache-Control':'no-store',...headers}})}
function bytes(x){return typeof x==='string'?enc.encode(x):x}
function cat(...arrays){let b=new Uint8Array(arrays.reduce((n,a)=>n+a.length,0)),i=0;for(let a of arrays){b.set(a,i);i+=a.length}return b}
function b64(b){let a='';for(let i=0;i<b.length;i+=8192)a+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(a).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function unb64(s){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),x=>x.charCodeAt(0))}
async function digest(v){return b64(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(v))))}
async function equal(a,b){if(!a||!b)return false;const x=unb64(await digest(a)),y=unb64(await digest(b));let v=0;for(let i=0;i<x.length;i++)v|=x[i]^y[i];return v===0}
function random(n=32){return b64(crypto.getRandomValues(new Uint8Array(n)))}
const stmt=(env,q,...v)=>env.DB.prepare(q).bind(...v);
const first=(env,q,...v)=>stmt(env,q,...v).first();
const run=(env,q,...v)=>stmt(env,q,...v).run();
const all=async(env,q,...v)=>(await stmt(env,q,...v).all()).results;
const now=()=>Date.now();
function getCookie(request,key){return (request.headers.get('Cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(key+'='))?.slice(key.length+1)||''}
async function authenticate(req,env){const a=req.headers.get('Authorization');if(a){if(!a.startsWith('Bearer ')||!await equal(a.slice(7),env.BOT_API_KEY))fail(401,'Invalid API key');return {bot:true,role:'bot',actor:'bot'}}
const tok=getCookie(req,'recipe_session');if(!tok)return null;const hash=await digest(tok);const s=await first(env,'SELECT token_hash,expires_at,role,actor_id FROM sessions WHERE token_hash=? AND expires_at>?',hash,now());return s?{bot:false,hash,role:s.role,actor:s.actor_id,expiresAt:s.expires_at}:null}
function sameOrigin(req){const origin=req.headers.get('Origin');if(origin!==new URL(req.url).origin)fail(403,'Origin not allowed')}
function requireAuth(auth,household=false){if(!auth)fail(401,'Enter the household PIN');if(household&&auth.bot)fail(403,'Household access required')}
async function readBounded(req,max){if(Number(req.headers.get('Content-Length')||0)>max)fail(413,'Request too large');if(!req.body)return new Uint8Array();let reader=req.body.getReader(),total=0,chunks=[];try{for(;;){let {value,done}=await reader.read();if(done)break;total+=value.length;if(total>max){await reader.cancel();fail(413,'Request too large')}chunks.push(value)}return cat(...chunks)}finally{reader.releaseLock()}}
async function readJson(req,max=MAX_JSON){let b=await readBounded(req,max);try{return JSON.parse(dec.decode(b))}catch{fail(400,'Invalid JSON')}}
function str(x,name,max=300,optional=false){if(x==null&&optional)return null;if(typeof x!=='string'||(!optional&&!x.trim())||x.length>max)fail(400,'Invalid '+name);return x.trim()}
function int(x,name,min,max){if(!Number.isInteger(x)||x<min||x>max)fail(400,'Invalid '+name);return x}
function finite(x,name,min,max){if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)fail(400,'Invalid '+name);return x}
function url(x){if(!x)return null;try{let u=new URL(x);if(!['http:','https:'].includes(u.protocol))throw 0;return u.href}catch{fail(400,'Invalid source URL')}}
// Culinary measurements only; nutrition fields stay in standard grams.
function metricAmount(n,u){
 const k=String(u).toLowerCase().replace(/\s+/g,' ');
 if(/^(?:g|grams?)$/.test(k))return [n*.03527396195,'oz'];
 if(/^(?:kg|kilograms?)$/.test(k))return [n*2.2046226218,'lb'];
 if(/^(?:ml|millilit(?:er|re)s?)$/.test(k))return [n*.0338140227,'fl oz'];
 if(/^(?:l|lit(?:er|re)s?)$/.test(k))return [n*1.0566882094,'qt'];
 if(/^(?:cm|centimet(?:er|re)s?)$/.test(k))return [n/2.54,'in'];
 if(/^(?:mm|millimet(?:er|re)s?)$/.test(k))return [n/25.4,'in'];
 return null
}
function imperialText(value){
 if(typeof value!=='string')return value;
 const display=n=>String(Math.round(n*100)/100);
 const f=n=>Math.round(Number(n)*9/5+32);
 return value.replace(/(-?\d+(?:\.\d+)?)\s*(?:°\s*C\s*)?([–—-]|to)\s*(-?\d+(?:\.\d+)?)\s*(?:°\s*C\b|degrees?\s+Celsius\b|Celsius\b)/gi,(_,a,sep,b)=>f(a)+'–'+f(b)+'°F')
 .replace(/(-?\d+(?:\.\d+)?)\s*(?:°\s*C\b|degrees?\s+Celsius\b|\(?Celsius\)?)/gi,(_,n)=>f(n)+'°F')
 .replace(/\b(\d+(?:\.\d+)?)\s*C\b/g,(m,n)=>Number(n)>=40?f(n)+'°F':m)
 .replace(/\b(\d+(?:\.\d+)?)\s*(?:–|—|-|to)\s*(\d+(?:\.\d+)?)\s*(kg|kilograms?|g|grams?|ml|millilit(?:er|re)s?|l|lit(?:er|re)s?|cm|centimet(?:er|re)s?|mm|millimet(?:er|re)s?)\b/gi,(m,a,b,u,offset,whole)=>{
 if(/^(g|grams?)$/i.test(u)&&/^\s*(?:of\s+)?(?:protein|carbs?|carbohydrates?|fat|fiber|sugars?)\b/i.test(whole.slice(offset+m.length)))return m;
 const q=metricAmount(+a,u),w=metricAmount(+b,u);return q&&w?display(q[0])+'–'+display(w[0])+' '+q[1]:m
 })
 .replace(/\b(\d+(?:\.\d+)?)\s*(kg|kilograms?|g|grams?|ml|millilit(?:er|re)s?|l|lit(?:er|re)s?|cm|centimet(?:er|re)s?|mm|millimet(?:er|re)s?)\b/gi,(m,n,u,offset,whole)=>{
 const tail=whole.slice(offset+m.length),head=whole.slice(Math.max(0,offset-20),offset);
 if(/^(g|grams?)$/i.test(u)&&(/^\s*(?:of\s+)?(?:protein|carbs?|carbohydrates?|fat|fiber|sugars?)\b/i.test(tail)||/\b(?:protein|carbs?|carbohydrates?|fat|fiber|sugars?)\s*[:=]\s*$/i.test(head)))return m;
 const q=metricAmount(Number(n),u);return q?display(q[0])+' '+q[1]:m
 });
}
function imperialRecipeText(d){
 return {...d,ingredients:d.ingredients.map(i=>({...i,name:imperialText(i.name),...(i.note?{note:imperialText(i.note)}:{})})),directions:d.directions.map(imperialText),...(d.equipment?{equipment:d.equipment.map(imperialText)}:{}),notes:imperialText(d.notes),...(d.sourceNotes!==undefined?{sourceNotes:imperialText(d.sourceNotes)}:{})}
}
function normalize(d,requireMacros=false){
 if(!d||typeof d!=='object'||Array.isArray(d))fail(400,'Recipe must be an object');
 let tags=d.tags??[];if(!Array.isArray(tags)||tags.length>30)fail(400,'Invalid tags');
 let equipment=d.equipment??[];if(!Array.isArray(equipment)||equipment.length>30)fail(400,'Invalid equipment list');equipment=[...new Set(equipment.map(v=>str(v,'equipment item',150)))];
 let ingredients=d.ingredients;if(!Array.isArray(ingredients)||!ingredients.length||ingredients.length>150)fail(400,'Invalid ingredients');
 let directions=d.directions;if(!Array.isArray(directions)||!directions.length||directions.length>100)fail(400,'Invalid directions');
 const scope=d.nutritionScope; if(scope!==undefined&&!['full','partial','unknown'].includes(scope))fail(400,'Invalid nutrition scope');const scopeNote=str(d.nutritionScopeNote,'nutrition scope note',240,true);if(scope==='partial'&&!scopeNote)fail(400,'Describe which part of the recipe nutrition covers');if(d.timeEstimated!==undefined&&typeof d.timeEstimated!=='boolean')fail(400,'Invalid time estimate flag');const timeNotes=str(d.timeNotes,'time notes',500,true);const passiveTimeNote=str(d.passiveTimeNote,'passive time note',500,true);if(d.nutritionBasis!==undefined&&!['source','estimated','unknown'].includes(d.nutritionBasis))fail(400,'Invalid nutrition basis');
 let m=d.macrosPerServing??{};if(typeof m!=='object'||Array.isArray(m))fail(400,'Invalid per-serving macros');const macro=(k,max)=>{if(m[k]==null){if(requireMacros&&scope!=='unknown')fail(400,'Per-serving '+k+' required for bot publishing');return null}return finite(m[k],k,0,max)};
 if(scope==='unknown'&&Object.values(m).some(v=>v!=null))fail(400,'Unknown nutrition cannot include numerical totals');if(scope==='unknown'&&requireMacros&&!scopeNote)fail(400,'Explain why nutrition could not be estimated');
 let photo=d.photo==null?null:{origin:d.photo.origin,alt:str(d.photo.alt??'','photo description',250,true)};
 if(photo&&!['ai','original','personal'].includes(photo.origin))fail(400,'Invalid photo origin');
 return imperialRecipeText({title:str(d.title,'title',180),servings:int(d.servings,'servings',1,1000),prepMinutes:int(d.prepMinutes,'prepMinutes',0,10080),cookMinutes:int(d.cookMinutes,'cookMinutes',0,10080),...(d.passiveMinutes!==undefined?{passiveMinutes:int(d.passiveMinutes,'passiveMinutes',0,100800)}:{}),...(d.passiveTimeNote!==undefined?{passiveTimeNote:passiveTimeNote||''}:{}),...(d.nutritionBasis!==undefined?{nutritionBasis:d.nutritionBasis}:{}),...(scope!==undefined?{nutritionScope:scope,nutritionScopeNote:scopeNote||''}:{}),...(d.timeEstimated!==undefined?{timeEstimated:d.timeEstimated,timeNotes:timeNotes||''}:{}),tags:[...new Set(tags.map(t=>str(t,'tag',60).toLowerCase()))],...(equipment.length?{equipment}:{}),ingredients:ingredients.map((i,n)=>{if(!i||typeof i!=='object')fail(400,'Invalid ingredient');let unit=str(i.unit??'','unit',20,true)||'';let quantity=i.quantity==null?null:finite(i.quantity,'quantity',0,100000);if(!UNITS.has(unit)){const converted=quantity===null?null:metricAmount(quantity,unit);if(!converted||!UNITS.has(converted[1]))fail(400,'Use imperial or count units');quantity=Math.round(converted[0]*10000)/10000;unit=converted[1]}if(['not specified','as needed'].includes(unit)&&quantity!==null)fail(400,'Use an empty quantity for an unspecified amount');let group=str(i.group,'ingredient group',100,true);return {name:str(i.name,'ingredient name',250),quantity,unit,...(group?{group}:{}), ...(i.note?{note:str(i.note,'ingredient note',500)}:{})}}),directions:directions.map(s=>str(s,'direction',4000)),macrosPerServing:{calories:macro('calories',100000),protein:macro('protein',10000),fat:macro('fat',10000),carbs:macro('carbs',10000)},macroNotes:str(d.macroNotes??'','macro notes',4000,true)||'',notes:str(d.notes??'','notes',8000,true)||'',...(d.sourceNotes!==undefined?{sourceNotes:str(d.sourceNotes,'source notes',8000,true)||''}:{}),...(d.sourceItemKey!==undefined?{sourceItemKey:validatedSourceKey(d.sourceItemKey)}:{}),sourceUrl:url(d.sourceUrl),sourceAttribution:str(d.sourceAttribution,'source attribution',500,true),photo});
}
// Enrich only bot-created cards; human edits remain authoritative.
function enrichRecipe(d,catalog){
 const ingredientNames=d.ingredients.map(i=>i.name.toLowerCase().replace(/[-–]/g,' ')).filter(n=>!/^optional\b/.test(n));
 const title=d.title.toLowerCase().replace(/[-–]/g,' '),directions=d.directions.join(' ').toLowerCase(),ingredients=ingredientNames.join(' | ');
 const proteinNames=ingredientNames.filter(n=>!(/\b(?:broth|stock|bouillon|seasoning|extract|flavou?r(?:ing)?)\b/.test(n)));
 const dairyNames=ingredientNames.filter(n=>!(/\b(?:almond|coconut|soy|oat|cashew|peanut|nut|plant based|vegan|dairy free|non dairy)\s+(?:milk|cream|butter|cheese|yogurt)\b/.test(n))); 
 const proteinOnly=new Set(['beef','ground beef','steak','pork','bacon','chicken','turkey','bison','lamb','seafood','fish']);
 const matches=(re,name)=>re.test((proteinOnly.has(name)?proteinNames:['dairy','cheese'].includes(name)?dairyNames:ingredientNames).join(' | '));
 const aliases={
  beef:/\b(?:beef|steak|ribeye|sirloin|brisket|chuck roast|ground chuck|short ribs|filet mignon)\b/,
  'ground beef':/\b(?:ground beef|ground chuck|beef mince|minced beef|ground sirloin|hamburger meat)\b/,
  steak:/\b(?:steak|ribeye|sirloin|filet mignon|t bone|porterhouse|new york strip)\b/,
  pork:/\b(?:pork|bacon|ham|pancetta|prosciutto|pork chops)\b/,
  bacon:/\bbacon\b/, chicken:/\bchicken\b/, turkey:/\bturkey\b/, bison:/\bbison\b/, lamb:/\blamb\b/,
  seafood:/\b(?:salmon|tuna|cod|trout|tilapia|fish|shrimp|prawns?|crab|lobster|scallops?)\b/,
  fish:/\b(?:salmon|tuna|cod|trout|tilapia|fish)\b/,
  eggs:/\beggs?\b/, dairy:/\b(?:cheese|milk|cream|butter|yogurt|ghee|whey|sour cream)\b/,
  cheese:/\b(?:cheese|cheddar|mozzarella|parmesan|gouda|feta|ricotta|provolone|brie)\b/
 };
 const ingredientOnly=Object.keys(aliases);
 const methods={
  baked:/\b(?:bake|baked|preheat (?:the |your )?oven)\b/,
  grilled:/\b(?:grill|grilled|grilling)\b/, smoked:/\b(?:smoke (?:at|for|until)|smoker|smoking (?:at|for|until))\b/,
  'air fryer':/\b(?:air fryer|air fry)\b/, 'slow cooker':/\b(?:slow cooker|crock ?pot)\b/,
  'instant pot':/\b(?:instant pot|pressure cooker)\b/
 };
 const exact=(name,t)=>{const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return new RegExp('(?:^|[^a-z0-9])'+escaped+'(?:s|es)?(?:$|[^a-z0-9])','i').test(t)};
 const approved=new Set(catalog), chosen=new Set(d.tags.filter(t=>approved.has(t)));
 for(const tag of catalog){
  const name=tag.replace(/[-–]/g,' ');
  if(ingredientOnly.includes(name)?matches(aliases[name],name):methods[name]?methods[name].test(title+' '+directions):exact(name,ingredients)||exact(name,title))chosen.add(tag);
 }
 d.tags=[...chosen].slice(0,30);
 // Keep specialized equipment and cookware. Do not list everyday measuring/serving utensils.
 const ordinary=/^(?:(?:a |an |the )?(?:set of )?(?:measuring (?:cups?|spoons?|jugs?)|tablespoons?|teaspoons?|(?:wooden |rubber |silicone |metal )?spoons?|(?:kitchen |chef'?s |paring )?knives?|knife|forks?|cutting boards?|mixing bowls?|bowls?|plates?|serving dishes?|paper towels?|tongs?|(?:rubber |silicone )?spatulas?|whisks?))(?:\s*\([^)]*\))?$/i;
 const equip=(d.equipment||[]).filter(v=>!ordinary.test(v.trim()));
 const has=(re)=>equip.some(x=>re.test(x.toLowerCase()));
 const add=(label,re,existing=re)=>{if(re.test(directions)&&!has(existing))equip.push(label)};
 add('Food processor',/\bfood processor\b/);
 add('Stand mixer',/\bstand mixer\b/);
 add('Hand mixer',/\b(?:electric |handheld |hand )mixer\b/);
 add('Mixer',/\b(?:using|use|with|in) (?:an? |the )?mixer\b/,/\bmixer\b/);
 add('Immersion blender',/\bimmersion blender\b/);
 add('Blender',/\bblender\b/,/\bblender\b/);
 add('Air fryer',/\bair fry(?:er)?\b/);
 add('Slow cooker',/\b(?:slow cooker|crock ?pot)\b/,/\b(?:slow cooker|crock ?pot)\b/);
 add('Pressure cooker',/\b(?:pressure cooker|instant pot)\b/,/\b(?:pressure cooker|instant pot)\b/);
 add('Smoker',/\bsmoker\b|\bsmoke (?:at|for)\b/);
 add('Grill',/\b(?:preheat|heat|on) (?:the |a |your )?grill\b/);
 add('Oven',/\b(?:preheat (?:the |your )?oven|bake|oven)\b/,/\b(?:oven|air fryer|smoker)\b/);
 add('Cast-iron skillet',/\bcast[- ]iron skillet\b/,/\bskillet\b/);
 add('Skillet',/\b(?:skillet|frying pan|sauté pan)\b/,/\b(?:skillet|frying pan|sauté pan|griddle)\b/);
 add('Griddle',/\bgriddle\b/);
 add('Dutch oven',/\bdutch oven\b/);
 add('Saucepan',/\bsaucepan\b/);
 add('Baking dish',/\b(?:baking dish|casserole dish)\b/,/\b(?:baking dish|casserole dish)\b/);
 add('Baking sheet',/\b(?:baking sheet|sheet pan|cookie sheet)\b/,/\b(?:baking sheet|sheet pan|cookie sheet)\b/);
 add('Muffin tin',/\b(?:muffin tin|muffin pan)\b/,/\b(?:muffin tin|muffin pan)\b/);
 add('Springform pan',/\bspringform pan\b/);
 add('Meat thermometer',/\b(?:meat|instant[- ]read|probe) thermometer\b/,/\bthermometer\b/);
 d.equipment=[...new Map(equip.map(v=>[v.toLowerCase(),v])).values()].slice(0,30);
 if(!d.equipment.length)delete d.equipment;
 return d;
}
const TRASH_DAYS=30,trashCutoff=()=>new Date(now()-TRASH_DAYS*DAY).toISOString();
const recipeStats='SELECT r.*, (SELECT COUNT(*) FROM cook_events c WHERE c.recipe_id=r.id) AS times_cooked, (SELECT MAX(cooked_at) FROM cook_events c WHERE c.recipe_id=r.id) AS last_cooked_at FROM recipes r';
function canDelete(row,auth){return !row.deleted_at&&!!auth&&!auth.bot&&(auth.role==='owner'||(auth.role==='guest'&&row.created_by===auth.actor))}
// Old cards remain readable. Explicit coverage supplied on new/edit requests is preferred.
function recipeMetadata(d){
 const m=d.macrosPerServing||{},notes=d.macroNotes||'',present=Object.values(m).filter(v=>v!=null).length;
 const legacyPart=notes.match(/(?:estimated )?per (bun|crust|sauce|dressing|patty|filling) only\b/i);
 const scope=!present?'unknown':d.nutritionScope==='partial'||legacyPart||present<4?'partial':d.nutritionScope||'full';
 const note=d.nutritionScopeNote||(legacyPart?legacyPart[1][0].toUpperCase()+legacyPart[1].slice(1)+' only; other recipe components not included.':scope==='partial'?'Some nutrition values or recipe components are missing.':'');
 const timeEstimated=d.timeEstimated??/\b(?:prep time|cook time|timing)\b[^.]{0,100}\b(?:estimate[sd]?|assumed|not stated|not specify|unspecified)\b/i.test((d.notes||'')+' '+(d.sourceNotes||''));
 const timeNotes=d.timeNotes||(timeEstimated?'Timing is estimated; actual preparation may vary.':'');
 const nutritionBasis=!present?'unknown':d.nutritionBasis??(/\b(?:estimat(?:e|ed|es)|approximate|calculated|assum(?:e|es|ed|ing|ption)|USDA)\b/i.test(notes)?'estimated':/\b(?:as reported by|reported by the source|source-reported|published nutrition)\b/i.test(notes)?'source':'unknown');
 const ingredients=d.ingredients.map(i=>i.quantity==null&&i.unit==='to taste'&&/quantit(?:y|ies) not specified|does not state (?:meat )?weight/i.test([i.group,i.note].join(' '))?{...i,unit:'not specified'}:i);
 return {nutritionScope:scope,nutritionScopeNote:note,nutritionBasis,timeEstimated,timeNotes,passiveMinutes:d.passiveMinutes??0,passiveTimeNote:d.passiveTimeNote||'',ingredients};
}
function material(row,auth=null){let d=imperialRecipeText(JSON.parse(row.document)),m=d.macrosPerServing;return {...d,...recipeMetadata(d),equipment:(d.equipment??[]).filter(x=>!/^\s*(?:mixing spoon|whisk or fork)\s*$/i.test(x)),...(auth?{canDelete:canDelete(row,auth)}:{}),id:row.id,revision:row.revision,favorite:!!row.favorite,disliked:!!row.disliked,timesCooked:Number(row.times_cooked||0),lastCookedAt:row.last_cooked_at??null,createdAt:row.created_at,updatedAt:row.updated_at,totalMinutes:d.prepMinutes+d.cookMinutes+(d.passiveMinutes??0),macrosWholeRecipe:Object.fromEntries(Object.entries(m).map(([k,v])=>[k,v==null?null:Math.round(v*d.servings*100)/100])),photo:row.photo_key?{...d.photo,url:(row.deleted_at?'/api/admin/deleted/'+row.id+'/photo':'/api/photos/'+row.id)+'?rev='+row.revision}:null,...(row.deleted_at?{deletedAt:row.deleted_at,archivedAt:row.deleted_at,expiresAt:new Date(Date.parse(row.deleted_at)+TRASH_DAYS*DAY).toISOString()}:{} )}}
async function parseRecipe(req,requireMacros=false){
 const type=req.headers.get('Content-Type')||'';
 if(type.includes('multipart/form-data')){
  let len=Number(req.headers.get('Content-Length')||0);if(len>MAX_IMAGE+MAX_JSON+65536)fail(413,'Image or recipe too large');
  let bounded=await readBounded(req,MAX_IMAGE+MAX_JSON+65536), form;try{form=await new Response(bounded,{headers:{'Content-Type':type}}).formData()}catch{fail(400,'Invalid multipart form data')}let raw=form.get('recipe'), file=form.get('photo');if(typeof raw!=='string'||raw.length>MAX_JSON)fail(400,'Multipart recipe JSON required');
  let d;try{d=JSON.parse(raw)}catch{fail(400,'Invalid recipe JSON')}
  if(file&&typeof file==='string')fail(400,'Photo must be a file');
  if(d.disliked!==undefined&&typeof d.disliked!=='boolean')fail(400,'Not liked must be true or false');return {d:normalize(d,requireMacros),file:file||null,removePhoto:d.removePhoto===true,disliked:d.disliked};
 }
 if(!type.includes('application/json'))fail(415,'Use JSON or multipart/form-data');
 let raw=await readJson(req);if(raw.disliked!==undefined&&typeof raw.disliked!=='boolean')fail(400,'Not liked must be true or false');return {d:normalize(raw,requireMacros),file:null,removePhoto:raw.removePhoto===true,disliked:raw.disliked}
}
async function validatePhoto(file){if(!file)return null;if(!file.size||file.size>MAX_IMAGE)fail(413,'Photo must be 1 byte–10 MB');const b=new Uint8Array(await file.arrayBuffer());let type;
 if(b[0]===255&&b[1]===216&&b[2]===255)type='image/jpeg';
 else if(b.slice(0,8).every((v,i)=>v===[137,80,78,71,13,10,26,10][i])&&b.length>=24)type='image/png';
 else if(dec.decode(b.slice(0,4))==='RIFF'&&dec.decode(b.slice(8,12))==='WEBP')type='image/webp';
 else fail(415,'JPEG, PNG or WebP required');
 if(file.type&&file.type!==type)fail(415,'Photo type does not match bytes');
 return {b,type,digest:await digest(b)}
}
function validatedSourceKey(v){if(typeof v!=='string'||!/^m(?:0[1-9]|[1-9][0-9])-r(?:0[1-9]|[1-9][0-9])$/.test(v))fail(400,'Use a stable media and recipe key like m01-r01');return v}
function canonicalSource(v){if(!v)return null;try{const u=new URL(v);u.hash='';for(const k of [...u.searchParams.keys()])if(/^utm_/i.test(k)||/^(fbclid|gclid)$/i.test(k)||(/^(x.com|twitter.com|www.x.com|www.twitter.com)$/i.test(u.hostname)&&/^(s|t)$/i.test(k)))u.searchParams.delete(k);if(/^(www\.)?twitter\.com$/i.test(u.hostname))u.hostname='x.com';u.searchParams.sort();if(u.pathname.length>1)u.pathname=u.pathname.replace(/\/+$/,'');return u.href}catch{return null}}
async function deletedSource(env,source,itemKey=null){const canonical=canonicalSource(source);if(!canonical)return false;const rows=await all(env,"SELECT document FROM recipes WHERE deleted_at>? AND json_extract(document,'$.sourceUrl') IS NOT NULL",trashCutoff());return rows.some(r=>{const d=JSON.parse(r.document);return canonicalSource(d.sourceUrl)===canonical&&(d.sourceItemKey??null)===itemKey})}
async function purgeDeletedRow(env,row){
 const condition='id=? AND revision=? AND deleted_at IS NOT NULL';
 const args=[row.id,row.revision];
 const [,,result]=await env.DB.batch([
 stmt(env,'INSERT OR IGNORE INTO deleted_recipe_keys(key) SELECT s.key FROM submissions s JOIN recipes r ON r.id=s.recipe_id WHERE r.id=? AND r.revision=? AND r.deleted_at IS NOT NULL',...args),
 stmt(env,'INSERT OR IGNORE INTO recipe_photo_cleanup(photo_key) SELECT photo_key FROM recipes WHERE '+condition+' AND photo_key IS NOT NULL',...args),
 stmt(env,'DELETE FROM recipes WHERE '+condition,...args)
 ]);
 return !!result.meta.changes
}
async function cleanTrashPhotos(env){const pending=await all(env,'SELECT photo_key FROM recipe_photo_cleanup LIMIT 20');let cleaned=0;for(const {photo_key} of pending){try{await env.BUCKET.delete(photo_key);await run(env,'DELETE FROM recipe_photo_cleanup WHERE photo_key=?',photo_key);cleaned++}catch{console.error('Archived recipe photo cleanup will retry')}}return cleaned}
async function purgeExpiredTrash(env){const rows=await all(env,'SELECT id,revision FROM recipes WHERE deleted_at<=? ORDER BY deleted_at LIMIT 20',trashCutoff());let purged=0;for(const row of rows)if(await purgeDeletedRow(env,row))purged++;const photos=await cleanTrashPhotos(env);return {purged,photos}}
function archiveMaterial(row,auth,legacy=false){
 const d=JSON.parse(row.document),archivedAt=row.deleted_at,expiresAt=new Date(Date.parse(archivedAt)+TRASH_DAYS*DAY).toISOString();
 if(auth.bot)return {id:row.id,revision:row.revision,title:d.title,sourceUrl:d.sourceUrl??null,sourceItemKey:d.sourceItemKey??null,archivedAt,expiresAt};
 const r=material(row,auth);return {...r,archivedAt,...(r.photo&&!legacy?{photo:{...r.photo,url:'/api/archive/'+row.id+'/photo?rev='+row.revision}}:{})}
}
async function archiveRecords(req,env,auth,m,id=null,action=null,legacy=false){
 requireAuth(auth);if(legacy&&(auth.bot||auth.role!=='owner'))fail(403,'Owner access required');
 if(!id&&action==='clear'){
  if(auth.bot||auth.role!=='owner')fail(403,'Only the household owner can permanently clear the Archive');
  if(m!=='POST')fail(405,'Method not allowed');
  const d=await readJson(req,128*1024);
  if(!Array.isArray(d.recipes)||!d.recipes.length||d.recipes.length>500)fail(400,'Confirm between 1 and 500 archived recipes');
  const selected=d.recipes.map(x=>{if(!x||!isUuid(x.id)||!Number.isSafeInteger(x.revision)||x.revision<1)fail(400,'Invalid archived recipe');return {id:x.id,revision:x.revision}});
  if(new Set(selected.map(x=>x.id)).size!==selected.length)fail(400,'Duplicate archived recipe selection');
  const args=[JSON.stringify(selected),trashCutoff(),selected.length];
  // All selected rows must still exist and be archived. D1 batch is atomic.
  const cte=`WITH wanted AS MATERIALIZED (SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.revision') AS revision FROM json_each(?)),targets AS MATERIALIZED (SELECT r.id,r.photo_key FROM recipes r JOIN wanted w ON w.id=r.id AND w.revision=r.revision WHERE r.deleted_at>?),valid AS MATERIALIZED (SELECT COUNT(*) AS n FROM targets) `;
  const [,,result]=await env.DB.batch([
   stmt(env,cte+'INSERT OR IGNORE INTO deleted_recipe_keys(key) SELECT s.key FROM submissions s JOIN targets t ON s.recipe_id=t.id WHERE (SELECT n FROM valid)=?',...args),
   stmt(env,cte+'INSERT OR IGNORE INTO recipe_photo_cleanup(photo_key) SELECT photo_key FROM targets WHERE photo_key IS NOT NULL AND (SELECT n FROM valid)=?',...args),
   stmt(env,cte+'DELETE FROM recipes WHERE id IN (SELECT id FROM targets) AND (SELECT n FROM valid)=?',...args)
  ]);
  if(result.meta.changes!==selected.length)fail(409,'Nothing was cleared. Refresh the Archive and try again.');
  await cleanTrashPhotos(env);return json({cleared:selected.length})
 }
 if(!id){if(m!=='GET')fail(405,'Method not allowed');await purgeExpiredTrash(env);const rows=await all(env,recipeStats+' WHERE r.deleted_at>? ORDER BY r.deleted_at DESC',trashCutoff());return json({recipes:rows.map(row=>archiveMaterial(row,auth,legacy)),retentionDays:TRASH_DAYS,canClear:!auth.bot&&auth.role==='owner'})}
 const row=await first(env,recipeStats+' WHERE r.id=? AND r.deleted_at>?',id,trashCutoff());if(!row)fail(404,'Archived recipe not found or 30-day recovery period expired');
 if(action==='photo'&&m==='GET'){requireAuth(auth,true);if(!row.photo_key)fail(404,'Photo not found');const f=await env.BUCKET.get(row.photo_key);if(!f)fail(404,'Photo not found');return new Response(f.body,{headers:{...SEC,'Content-Type':row.photo_type,'Cache-Control':'private, no-store'}})}
 if(!action&&m==='DELETE'&&(auth.bot||auth.role!=='owner'))fail(403,'Only the household owner can permanently clear the Archive');
 if(req.headers.get('If-Match')!=='"'+row.revision+'"')fail(412,'Recipe has changed; reload');
 if(action==='restore'&&m==='POST'){
  const ts=new Date().toISOString();
  const [result]=await env.DB.batch([stmt(env,'UPDATE recipes SET deleted_at=NULL, revision=revision+1,updated_at=? WHERE id=? AND revision=? AND deleted_at>?',ts,id,row.revision,trashCutoff()),stmt(env,"UPDATE recipe_intake SET reviewed_at=COALESCE(reviewed_at,?) WHERE recipe_id=? AND status='completed' AND changes()>0",ts,id)]);
  if(!result.meta.changes)fail(412,'Recipe has changed or recovery period expired');const restored=await first(env,recipeStats+' WHERE r.id=? AND r.deleted_at IS NULL',id);return json(material(restored,auth),200,{'ETag':'"'+restored.revision+'"'})
 }
 if(!action&&m==='DELETE'){if(!await purgeDeletedRow(env,row))fail(412,'Recipe has changed');await cleanTrashPhotos(env);return json({deleted:true,permanent:true,cleared:true})}
 fail(405,'Method not allowed')
}
async function archiveMaintenance(req,env){
 const a=req.headers.get('Authorization')||'';
 if(!env.ARCHIVE_MAINTENANCE_KEY||!a.startsWith('Bearer ')||!await equal(a.slice(7),env.ARCHIVE_MAINTENANCE_KEY))fail(401,'Archive maintenance access required');
 if(req.method==='GET'){const expired=await first(env,'SELECT COUNT(*) AS count FROM recipes WHERE deleted_at<=?',trashCutoff()),photos=await first(env,'SELECT COUNT(*) AS count FROM recipe_photo_cleanup');return json({expired:Number(expired.count),pendingPhotos:Number(photos.count)})}
 if(req.method!=='POST')fail(405,'Method not allowed');
 let purged=0,photos=0;for(let i=0;i<10;i++){const r=await purgeExpiredTrash(env);purged+=r.purged;photos+=r.photos;if(r.purged<20&&r.photos<20)break}
 const remaining=await first(env,'SELECT COUNT(*) AS count FROM recipes WHERE deleted_at<=?',trashCutoff()),pending=await first(env,'SELECT COUNT(*) AS count FROM recipe_photo_cleanup');
 return json({purged,photos,expiredRemaining:Number(remaining.count),pendingPhotos:Number(pending.count)})
}
async function insertRecipe(req,env,auth,ctx){
 const key=req.headers.get('Idempotency-Key');if(!key||key.length>128||!/^[a-zA-Z0-9._:-]+$/.test(key))fail(400,'A valid Idempotency-Key is required');
 await purgeExpiredTrash(env);
 const parsed=await parseRecipe(req,auth.bot), photo=await validatePhoto(parsed.file);
 if(await first(env,'SELECT key FROM deleted_recipe_keys WHERE key=?',key))fail(409,'This original submission was permanently cleared');
 if(parsed.d.sourceItemKey){if(!auth.bot)fail(403,'Only the Recipe Bot can identify source recipe items');return insertMultiRecipe(req,env,auth,ctx,key,parsed,photo)}
 if(key.startsWith('multi:'))fail(400,'Multiple recipe publishing requires a source item key');
 if(auth.bot&&await deletedSource(env,parsed.d.sourceUrl))fail(409,'This recipe is in the Archive. Open Settings → Archive to restore it.');
 const submission=auth.bot&&isUuid(key)?await first(env,'SELECT * FROM recipe_intake WHERE id=?',key):null;
 if(submission){if(submission.options_json)fail(409,'Select and publish individual recipe choices');if(!['processing','completed'].includes(submission.status))fail(409,'Recipe submission is not claimed');if(submission.kind==='photo'){if(submission.status==='processing'&&Date.parse(submission.submitted_at)<=now()-DAY)fail(410,'Recipe photos expired; submit again');if(!parsed.d.sourceAttribution)fail(400,'Photo recipe requires source attribution');}else if(intakeSource(parsed.d.sourceUrl)!==submission.source_url)fail(409,'Recipe source does not match submission');}

 if(parsed.d.photo&&!photo)fail(400,'Photo metadata requires a photo on creation');
 if(photo&&!parsed.d.photo)parsed.d.photo={origin:'personal',alt:parsed.d.title};
 let hash=await digest(JSON.stringify(parsed.d)+'|'+(photo?.digest||''));
 let prior=await first(env,'SELECT digest,recipe_id FROM submissions WHERE key=?',key);
 if(prior){if(prior.digest!==hash)fail(409,'Idempotency key already used with different content');let row=await first(env,recipeStats+' WHERE r.id=?',prior.recipe_id);if(!row||row.deleted_at)fail(409,'Original submission is archived or cleared');return json(material(row,auth),200,{'ETag':'"'+row.revision+'"'})}
 if(submission?.status==='completed'&&submission.recipe_id){let row=await first(env,recipeStats+' WHERE r.id=?',submission.recipe_id);if(row&&!row.deleted_at)return json(material(row,auth),200,{'ETag':'"'+row.revision+'"'});fail(409,'Completed intake recipe no longer exists')}
 if(auth.bot)enrichRecipe(parsed.d,(await tagCatalog(env)).map(x=>x.tag));
 const id=crypto.randomUUID(), ts=new Date().toISOString(), pk=photo?id+'/'+random(16):null;
 if(photo)await env.BUCKET.put(pk,photo.b,{httpMetadata:{contentType:photo.type}});
 try{let statements=[stmt(env,'INSERT INTO recipes (id,revision,created_at,updated_at,document,photo_key,photo_type,created_by) VALUES (?,?,?,?,'+(auth.bot?"json_set(?,'$.tags',json((SELECT json_group_array(value) FROM json_each(?,'$.tags') WHERE value IN (SELECT tag FROM tag_catalog))))":'?')+',?,?,?)',id,1,ts,ts,JSON.stringify(parsed.d),...(auth.bot?[JSON.stringify(parsed.d)]:[]),pk,photo?.type??null,submission?.actor??auth.actor),stmt(env,'INSERT INTO submissions VALUES (?,?,?)',key,hash,id)];if(submission)statements.push(stmt(env,"UPDATE recipe_intake SET status='completed',recipe_id=?,updated_at=?,detail=NULL WHERE id=? AND status='processing'",id,ts,submission.id));await env.DB.batch(statements)}
 catch(e){if(pk)await env.BUCKET.delete(pk).catch(()=>{});let prior=await first(env,'SELECT digest,recipe_id FROM submissions WHERE key=?',key);if(prior&&prior.digest===hash){let row=await first(env,recipeStats+' WHERE r.id=?',prior.recipe_id);if(!row||row.deleted_at)fail(409,'Original submission is archived or cleared');return json(material(row,auth),200,{'ETag':'"'+row.revision+'"'})}throw e}
 const row=await first(env,recipeStats+' WHERE r.id=?',id);
 if(submission?.kind==='photo')await cleanupIntakePhotos(env,submission.id).catch(()=>console.error('Recipe scan cleanup will retry'));
 const notify=notifyNew(env,material(row),auth?.hash).catch(()=>{});
 if(ctx?.waitUntil)ctx.waitUntil(notify);else await notify;
 return json(material(row,auth),201,{'ETag':'"1"','Location':'/api/recipes/'+id});
}
async function updateRecipe(req,env,id,auth){
 let old=await first(env,recipeStats+' WHERE r.id=? AND r.deleted_at IS NULL',id);if(!old)fail(404,'Recipe not found');
 let rev=req.headers.get('If-Match');if(!rev)fail(428,'If-Match revision required');if(rev!=='"'+old.revision+'"')fail(412,'Recipe has changed; reload before saving');
 let parsed=await parseRecipe(req),photo=await validatePhoto(parsed.file);let previous=JSON.parse(old.document);if(previous.sourceItemKey){if(parsed.d.sourceItemKey&&parsed.d.sourceItemKey!==previous.sourceItemKey)fail(409,'Recipe source item cannot change');if(canonicalSource(parsed.d.sourceUrl)!==canonicalSource(previous.sourceUrl))fail(409,'Recipe source for a selected item cannot change');parsed.d.sourceItemKey=previous.sourceItemKey}else if(parsed.d.sourceItemKey)fail(409,'Source item identity cannot be added to an existing card');if(parsed.d.sourceNotes===undefined&&previous.sourceNotes!==undefined)parsed.d.sourceNotes=previous.sourceNotes;
 if(photo&&!parsed.d.photo)parsed.d.photo={origin:'personal',alt:parsed.d.title};
 if(parsed.removePhoto){if(photo)fail(400,'Cannot replace and remove the photo together');parsed.d.photo=null}
 else if(!photo){if(!old.photo_key&&parsed.d.photo)fail(400,'Upload a photo first');if(old.photo_key&&!parsed.d.photo)parsed.d.photo=previous.photo}
 const pk=photo?id+'/'+random(16):parsed.removePhoto?null:old.photo_key,pt=photo?photo.type:parsed.removePhoto?null:old.photo_type;
 if(photo)await env.BUCKET.put(pk,photo.b,{httpMetadata:{contentType:pt}});
 let result;
 try{
 const ts=new Date().toISOString(),update=stmt(env,'UPDATE recipes SET revision=revision+1,updated_at=?,document='+(auth.bot?"json_set(?,'$.tags',json((SELECT json_group_array(value) FROM json_each(?,'$.tags') WHERE value IN (SELECT tag FROM tag_catalog))))":'?')+',photo_key=?,photo_type=?,favorite=CASE WHEN ?=1 THEN 0 ELSE favorite END,disliked=COALESCE(?,disliked) WHERE id=? AND revision=? AND deleted_at IS NULL',ts,JSON.stringify(parsed.d),...(auth.bot?[JSON.stringify(parsed.d)]:[]),pk,pt,auth.bot||parsed.disliked===undefined?null:parsed.disliked?1:0,auth.bot||parsed.disliked===undefined?null:parsed.disliked?1:0,id,old.revision);
 if(auth.bot)result=await update.run();
 else [result]=await env.DB.batch([update,stmt(env,"UPDATE recipe_intake SET reviewed_at=COALESCE(reviewed_at,?) WHERE recipe_id=? AND status='completed' AND changes()>0",ts,id)])
 }catch(e){if(photo)await env.BUCKET.delete(pk).catch(()=>{});throw e}
 if(!result.meta.changes){if(photo)await env.BUCKET.delete(pk).catch(()=>{});fail(412,'Recipe has changed; reload')}
 if(old.photo_key&&old.photo_key!==pk)await env.BUCKET.delete(old.photo_key).catch(()=>{});
 let row=await first(env,recipeStats+' WHERE r.id=?',id);return json(material(row,auth),200,{'ETag':'"'+row.revision+'"'});
}
async function login(req,env){
 sameOrigin(req);if(!env.HOUSEHOLD_PIN||!/^[0-9]{6,12}$/.test(env.HOUSEHOLD_PIN))fail(503,'Household access has not been configured');
 const body=await readJson(req,1024), ip=await digest(req.headers.get('CF-Connecting-IP')||'local');
 const t=now(),window=t+15*60000;
 // Reserve an attempt atomically before checking any PIN. Concurrent requests
 // cannot all observe the same preliminary count and race past the limit.
 const upsert=" ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires_at>? THEN count+1 ELSE 1 END,expires_at=CASE WHEN expires_at>? THEN expires_at ELSE excluded.expires_at END WHERE expires_at<=? OR count<?";
 const [ipAttempt,globalAttempt]=await env.DB.batch([
  stmt(env,'INSERT INTO attempts VALUES (?,?,?)'+upsert,'ip:'+ip,1,window,t,t,t,6),
  stmt(env,'INSERT INTO attempts SELECT ?,?,? WHERE changes()>0'+upsert,'all',1,window,t,t,t,40)
 ]);
 if(!ipAttempt.meta.changes||!globalAttempt.meta.changes)fail(429,'Too many PIN attempts. Try again in 15 minutes.');
 const owner=await equal(String(body.pin??''),env.HOUSEHOLD_PIN),guest=!owner&&!!env.GUEST_PIN&&/^[0-9]{6,12}$/.test(env.GUEST_PIN)&&await equal(String(body.pin??''),env.GUEST_PIN);
 if(!owner&&!guest)fail(401,'Incorrect PIN');
 await run(env,'DELETE FROM attempts WHERE key=?','ip:'+ip);
 await run(env,'DELETE FROM sessions WHERE expires_at<=?',t);
 let tok=random(),hash=await digest(tok),role=owner?'owner':'guest',device=getCookie(req,'recipe_device');if(guest&&!/^[A-Za-z0-9_-]{43}$/.test(device))device=random();const actor=owner?'owner':'guest:'+await digest(device);await run(env,'INSERT INTO sessions (token_hash,expires_at,role,actor_id) VALUES (?,?,?,?)',hash,t+30*DAY,role,actor);
 const headers=new Headers({...SEC,'Content-Type':'application/json','Cache-Control':'no-store'});headers.append('Set-Cookie','recipe_session='+tok+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000');if(guest)headers.append('Set-Cookie','recipe_device='+device+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=31536000');return new Response(JSON.stringify({authenticated:true,role,expiresAt:t+30*DAY}),{status:200,headers});
}
async function logout(req,env,auth){sameOrigin(req);if(auth&&!auth.bot)await run(env,'DELETE FROM sessions WHERE token_hash=?',auth.hash);return json({ok:true},200,{'Set-Cookie':'recipe_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0','Clear-Site-Data':'"cache", "storage"'})}
function allowedPushEndpoint(u){try{const url=new URL(u);return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&(url.hostname.endsWith('.push.apple.com')||url.hostname==='web.push.apple.com'||url.hostname==='fcm.googleapis.com'||url.hostname==='updates.push.services.mozilla.com')&&url.pathname.length>1&&u.length<2048}catch{return false}}
async function subscription(req,env,auth){
 requireAuth(auth,true);sameOrigin(req);let body=await readJson(req,8192);
 if(req.method==='DELETE'){if(typeof body.endpoint==='string')await run(env,'DELETE FROM push_subscriptions WHERE endpoint=? AND token_hash=?',body.endpoint,auth.hash);return json({ok:true})}
 if(!env.VAPID_PUBLIC_KEY||!env.VAPID_PRIVATE_JWK||!env.VAPID_SUBJECT)fail(503,'Push notifications are not configured');
 let {endpoint,keys}=body;if(!allowedPushEndpoint(endpoint)||!keys)fail(400,'Unsupported push endpoint');
 try{if(unb64(keys.p256dh).length!==65||unb64(keys.auth).length!==16)throw 0}catch{fail(400,'Invalid subscription keys')}
 await run(env,'INSERT INTO push_subscriptions VALUES (?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET token_hash=excluded.token_hash,p256dh=excluded.p256dh,auth=excluded.auth,created_at=excluded.created_at',endpoint,auth.hash,keys.p256dh,keys.auth,now());
 return json({subscribed:true},201)
}
async function hkdf(ikm,salt,info,len){const key=await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']);return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},key,len*8))}
async function encodePush(sub,payload){
 let ua=unb64(sub.p256dh),auth=unb64(sub.auth),salt=crypto.getRandomValues(new Uint8Array(16));
 const sender=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),as=new Uint8Array(await crypto.subtle.exportKey('raw',sender.publicKey));
 const publicKey=await crypto.subtle.importKey('raw',ua,{name:'ECDH',namedCurve:'P-256'},false,[]), shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:publicKey},sender.privateKey,256));
 let ikm=await hkdf(shared,auth,cat(enc.encode('WebPush: info\0'),ua,as),32);
 const cek=await hkdf(ikm,salt,enc.encode('Content-Encoding: aes128gcm\0'),16), nonce=await hkdf(ikm,salt,enc.encode('Content-Encoding: nonce\0'),12);
 let plaintext=cat(enc.encode(JSON.stringify(payload)),new Uint8Array([2]));
 if(plaintext.length>3993)throw Error('push payload too large');
 const key=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
 let encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},key,plaintext));
 const h=new Uint8Array(5);new DataView(h.buffer).setUint32(0,4096);h[4]=as.length;return cat(salt,h,as,encrypted)
}
async function vapid(env,endpoint){
 const header=b64(enc.encode(JSON.stringify({typ:'JWT',alg:'ES256'}))),payload=b64(enc.encode(JSON.stringify({aud:new URL(endpoint).origin,exp:Math.floor(now()/1000)+12*3600,sub:env.VAPID_SUBJECT})));
 const unsigned=header+'.'+payload,key=await crypto.subtle.importKey('jwk',JSON.parse(env.VAPID_PRIVATE_JWK),{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const sig=new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,enc.encode(unsigned)));
 return 'vapid t='+unsigned+'.'+b64(sig)+', k='+env.VAPID_PUBLIC_KEY
}
async function notifyNew(env,recipe,actor){
 if(!env.VAPID_PRIVATE_JWK||!env.VAPID_PUBLIC_KEY||!env.VAPID_SUBJECT)return;
 let subscriptions=await all(env,'SELECT p.* FROM push_subscriptions p JOIN sessions s ON s.token_hash=p.token_hash WHERE s.expires_at>?',now());
 await Promise.allSettled(subscriptions.filter(s=>s.token_hash!==actor&&allowedPushEndpoint(s.endpoint)).map(async s=>{
  const payload={title:'New recipe added',body:recipe.title,url:'/recipe/'+recipe.id,tag:'recipe-'+recipe.id};
  let encrypted=await encodePush(s,payload);
  const r=await fetch(s.endpoint,{method:'POST',headers:{Authorization:await vapid(env,s.endpoint),'Content-Type':'application/octet-stream','Content-Encoding':'aes128gcm','TTL':'86400','Urgency':'normal'},body:encrypted,redirect:'error'});
  if(r.status===410||r.status===404)await run(env,'DELETE FROM push_subscriptions WHERE endpoint=?',s.endpoint);
 }))
}
async function notifyIntakeSubmitter(env,row,reason,title='Recipe could not be added'){
 if(!row.requester_session||!env.VAPID_PRIVATE_JWK||!env.VAPID_PUBLIC_KEY||!env.VAPID_SUBJECT)return;
 const subs=await all(env,'SELECT p.* FROM push_subscriptions p JOIN sessions s ON s.token_hash=p.token_hash WHERE s.expires_at>? AND p.token_hash=?',now(),row.requester_session);
 const payload={title,body:reason,url:'/',tag:'recipe-intake-'+row.id};
 await Promise.allSettled(subs.filter(s=>allowedPushEndpoint(s.endpoint)).map(async s=>{
  const encrypted=await encodePush(s,payload),res=await fetch(s.endpoint,{method:'POST',headers:{Authorization:await vapid(env,s.endpoint),'Content-Type':'application/octet-stream','Content-Encoding':'aes128gcm','TTL':'86400','Urgency':'normal'},body:encrypted,redirect:'error'});
  if(res.status===410||res.status===404)await run(env,'DELETE FROM push_subscriptions WHERE endpoint=?',s.endpoint)
 }))
}
function groupedMarkdown(r,esc){
 const groups=new Map();for(const i of r.ingredients){const name=i.group||'',key=name.toLowerCase();if(!groups.has(key))groups.set(key,{name,items:[]});groups.get(key).items.push(i)}
 const grouped=[...groups.values()].some(g=>g.name);
 return [...groups.values()].map(g=>(grouped?'### '+esc(g.name||'Other ingredients')+'\n':'')+g.items.map(i=>'- '+(i.quantity??'')+' '+(i.unit==='to taste'?'To taste':i.unit==='not specified'?'Amount not specified':i.unit==='as needed'?'As needed':i.unit)+' '+esc(i.name)+(i.note?' ('+esc(i.note)+')':'')).join('\n')).join('\n\n')
}
function markdown(r){let esc=x=>String(x??'').replace(/\r/g,'');return '# '+esc(r.title)+(r.deletedAt?' (Archived)\n\nArchived: '+r.deletedAt+' | Expires: '+r.expiresAt:'')+'\n\nServings: '+r.servings+' | Prep: '+r.prepMinutes+' min | Cook: '+r.cookMinutes+' min'+(r.passiveMinutes?' | Rest/chill: '+r.passiveMinutes+' min | Elapsed: '+r.totalMinutes+' min':'')+(r.passiveTimeNote?' — '+esc(r.passiveTimeNote):'')+(r.timeEstimated?' (estimated)':'')+(r.timeNotes?' — '+esc(r.timeNotes):'')+'\nFavorite: '+(r.favorite?'yes':'no')+' | Not liked: '+(r.disliked?'yes':'no')+' | Times cooked: '+r.timesCooked+(r.lastCookedAt?' | Last cooked: '+r.lastCookedAt:'')+'\n\nTags: '+r.tags.join(', ')+'\n\n'+(r.photo?'![Dish](photos/'+r.id+'.'+(r.photo.url?'image':'image')+')\n\n':'')+((r.equipment||[]).length?'## Equipment\n'+r.equipment.map(i=>'- '+esc(i)).join('\n')+'\n\n':'')+'## Ingredients\n'+groupedMarkdown(r,esc)+'\n\n## Directions\n'+r.directions.map((d,i)=>(i+1)+'. '+esc(d)).join('\n')+'\n\n## Macros'+(r.nutritionScope==='partial'?' (partial nutrition)':r.nutritionScope==='unknown'?' (not available)':'')+'\n'+(r.nutritionBasis==='source'?'Source-reported nutrition\n':r.nutritionBasis==='estimated'?'Estimated nutrition\n':'')+(r.nutritionScopeNote?esc(r.nutritionScopeNote)+'\n':'')+'Per serving: '+JSON.stringify(r.macrosPerServing)+'\nWhole recipe: '+JSON.stringify(r.macrosWholeRecipe)+'\n'+esc(r.macroNotes)+(r.sourceNotes?'\n\n## Source notes & serving suggestions\n'+esc(r.sourceNotes):'')+'\n\n## Notes\n'+esc(r.notes)+'\n\nSource: '+esc(r.sourceUrl)+' '+esc(r.sourceAttribution)+'\n'}
function crc32(bytes){let crc=~0;for(let b of bytes){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}return (~crc)>>>0}
function header(n){let b=new Uint8Array(n);return[b,new DataView(b.buffer)]}
function zipStream(entries){
 const gen=(async function*(){let off=0,central=[];for await(const [name,data] of entries){let b=bytes(data),n=enc.encode(name),crc=crc32(b),[h,v]=header(30);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint32(14,crc,true);v.setUint32(18,b.length,true);v.setUint32(22,b.length,true);v.setUint16(26,n.length,true);let [c,w]=header(46);w.setUint32(0,0x02014b50,true);w.setUint16(4,20,true);w.setUint16(6,20,true);w.setUint16(8,0x800,true);w.setUint32(16,crc,true);w.setUint32(20,b.length,true);w.setUint32(24,b.length,true);w.setUint16(28,n.length,true);w.setUint32(42,off,true);central.push(cat(c,n));yield cat(h,n);yield b;off+=h.length+n.length+b.length}
 let start=off;for(let c of central){yield c;off+=c.length}let[e,v]=header(22);v.setUint32(0,0x06054b50,true);v.setUint16(8,central.length,true);v.setUint16(10,central.length,true);v.setUint32(12,off-start,true);v.setUint32(16,start,true);yield e})();
 return new ReadableStream({async pull(c){try{let r=await gen.next();if(r.done)c.close();else c.enqueue(r.value)}catch(e){c.error(e)}}})
}
async function exportRecipes(env,format,readOnly=false){
 if(!readOnly)await purgeExpiredTrash(env);
 // D1 batch provides a single consistent database snapshot. R2 photos are fetched
 // afterwards; if a concurrent edit removes one, streaming fails closed and the
 // backup verification must reject the incomplete ZIP rather than call it valid.
 const cutoff=trashCutoff(),queries=[
  stmt(env,recipeStats+' WHERE r.deleted_at IS NULL OR r.deleted_at>? ORDER BY r.created_at DESC',cutoff),
  stmt(env,'SELECT tag FROM tag_catalog ORDER BY tag COLLATE NOCASE'),
  stmt(env,'SELECT event_id AS eventId,recipe_id AS recipeId,cooked_at AS cookedAt FROM cook_events WHERE recipe_id IN (SELECT id FROM recipes WHERE deleted_at IS NULL OR deleted_at>?) ORDER BY cooked_at',cutoff)
 ];
 if(format==='zip')queries.push(stmt(env,'SELECT key,digest,recipe_id AS recipeId FROM submissions WHERE recipe_id IN (SELECT id FROM recipes WHERE deleted_at IS NULL OR deleted_at>?)',cutoff),stmt(env,'SELECT key FROM deleted_recipe_keys UNION SELECT s.key FROM submissions s JOIN recipes r ON r.id=s.recipe_id WHERE r.deleted_at<=?',cutoff));
 const [recipeResult,tagResult,cookResult,submissionResult,clearedResult]=await env.DB.batch(queries);
 const rows=recipeResult.results,allRecipes=rows.map(row=>material(row)),recipes=allRecipes.filter(r=>!r.deletedAt),recentlyDeleted=allRecipes.filter(r=>r.deletedAt),tags=tagResult.results.map(x=>x.tag),cookEvents=cookResult.results;
 const filename='Recipe-Book-'+new Date().toISOString().slice(0,10);
 if(format==='json')return new Response(JSON.stringify({schemaVersion:1,exportedAt:new Date().toISOString(),recipes,archive:recentlyDeleted,recentlyDeleted,cookEvents,tags},null,2),{headers:{...SEC,'Content-Type':'application/json','Content-Disposition':'attachment; filename="'+filename+'.json"','Cache-Control':'no-store'}});
 const tagList='# Tag catalog\n\n'+tags.map(t=>'- '+t).join('\n')+'\n\n---\n\n';
 if(format==='md')return new Response(tagList+allRecipes.map(r=>markdown(r).replace(/!\[Dish\]\([^)]*\)\n\n/, '')).join('\n---\n\n'),{headers:{...SEC,'Content-Type':'text/markdown','Content-Disposition':'attachment; filename="'+filename+'.md"','Cache-Control':'no-store'}});
 if(format!=='zip')fail(400,'Unsupported export format');
 const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
 const archived=allRecipes.map((r,i)=>({...r,photo:r.photo?{...r.photo,url:'photos/'+r.id+'.'+ext[rows[i].photo_type]}:null}));
 // Recovery metadata is private, not a credential: guest actors are one-way hashes of
 // high-entropy device IDs, never session hashes, cookies or raw device tokens.
 const recovery={version:1,ownership:rows.map(r=>({recipeId:r.id,actor:restoreActor(r.created_by)})),submissions:submissionResult.results,clearedSubmissionKeys:clearedResult.results.map(x=>x.key)};

 async function* files(){yield ['recipes.json',JSON.stringify({schemaVersion:1,exportedAt:new Date().toISOString(),recipes:archived.filter(r=>!r.deletedAt),archive:archived.filter(r=>r.deletedAt),recentlyDeleted:archived.filter(r=>r.deletedAt),cookEvents,tags,recovery},null,2)];yield ['recipes.md',tagList+archived.map(r=>markdown(r).replace('photos/'+r.id+'.image',r.photo?.url||'')).join('\n---\n\n')];for(let i=0;i<rows.length;i++){if(!rows[i].photo_key)continue;let f=await env.BUCKET.get(rows[i].photo_key);if(!f)throw Error('Missing photo');yield [archived[i].photo.url,new Uint8Array(await f.arrayBuffer())]}}
 return new Response(zipStream(files()),{headers:{...SEC,'Content-Type':'application/zip','Content-Disposition':'attachment; filename="'+filename+'.zip"','Cache-Control':'no-store'}});
}
// Bounded, stored ZIP recovery. Only accept the canonical, uncompressed format
// emitted by this app. Validate central and local records, exact paths, CRCs,
// schema and all relationships before writing a photo or database record.
const MAX_RESTORE=40*1024*1024,MAX_RESTORE_CARDS=500,MAX_RESTORE_EVENTS=20000,MAX_RESTORE_METADATA=20*1024*1024;
const restoreKey=v=>typeof v==='string'&&/^[a-zA-Z0-9._:-]{1,128}$/.test(v);
const restoreDigest=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
function restoreActor(v){return v==='owner'||v==='bot'||typeof v==='string'&&/^guest:[A-Za-z0-9_-]{43}$/.test(v)?v:'owner'}
function zipReadStored(b){
 let v=new DataView(b.buffer,b.byteOffset,b.byteLength),n=b.length;
 const bad=()=>fail(400,'Invalid or unsupported cookbook ZIP; use an original uncompressed Cookbook backup');
 if(n<22||v.getUint32(n-22,true)!==0x06054b50||v.getUint16(n-2,true)!==0)bad();
 const end=n-22,count=v.getUint16(end+10,true),centralSize=v.getUint32(end+12,true),start=v.getUint32(end+16,true);
 if(v.getUint16(end+4,true)||v.getUint16(end+6,true)||v.getUint16(end+8,true)!==count||count<2||count>MAX_RESTORE_CARDS+2||start+centralSize!==end)bad();
 const files=new Map(),utf8=new TextDecoder('utf-8',{fatal:true});
 let cp=start,lp=0;
 for(let i=0;i<count;i++){
  if(cp+46>end||v.getUint32(cp,true)!==0x02014b50)bad();
  const flags=v.getUint16(cp+8,true),method=v.getUint16(cp+10,true),crc=v.getUint32(cp+16,true),size=v.getUint32(cp+24,true),nameLen=v.getUint16(cp+28,true),extra=v.getUint16(cp+30,true),comment=v.getUint16(cp+32,true),offset=v.getUint32(cp+42,true);
  if(flags!==0x800||method!==0||v.getUint32(cp+20,true)!==size||extra||comment||v.getUint16(cp+34,true)||!nameLen||nameLen>100||cp+46+nameLen>end||offset!==lp||lp+30>start||v.getUint32(lp,true)!==0x04034b50)bad();
  if(v.getUint16(lp+6,true)!==flags||v.getUint16(lp+8,true)!==0||v.getUint32(lp+14,true)!==crc||v.getUint32(lp+18,true)!==size||v.getUint32(lp+22,true)!==size||v.getUint16(lp+26,true)!==nameLen||v.getUint16(lp+28,true)!==0||lp+30+nameLen+size>start)bad();
  let name,localName;try{name=utf8.decode(b.subarray(cp+46,cp+46+nameLen));localName=utf8.decode(b.subarray(lp+30,lp+30+nameLen))}catch{bad()}
  if(name!==localName||files.has(name)||!(name==='recipes.json'||name==='recipes.md'||/^photos\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:jpg|png|webp)$/.test(name)))bad();
  if(size>(name.startsWith('photos/')?MAX_IMAGE:MAX_RESTORE_METADATA))fail(413,'A backup entry is too large');
  const content=b.subarray(lp+30+nameLen,lp+30+nameLen+size);
  if(crc32(content)!==crc)fail(400,'Backup checksum failed');
  files.set(name,content);lp+=30+nameLen+size;cp+=46+nameLen;
 }
 if(cp!==end||lp!==start||!files.has('recipes.json')||!files.has('recipes.md'))bad();
 return files
}
function restoreDate(v,label){if(typeof v!=='string'||v.length!==24||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)fail(400,'Invalid backup '+label);return v}
function restoreList(v,label,max){if(!Array.isArray(v)||v.length>max)fail(400,'Invalid or too many '+label+' in backup');return v}
function restorePhotoType(b){
 if(b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';
 if(b.length>=24&&b.slice(0,8).every((v,i)=>v===[137,80,78,71,13,10,26,10][i]))return 'image/png';
 if(b.length>=12&&dec.decode(b.slice(0,4))==='RIFF'&&dec.decode(b.slice(8,12))==='WEBP')return 'image/webp';
 fail(400,'Invalid photo bytes in backup')
}
function parseRestore(files){
 let payload;try{payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(files.get('recipes.json')))}catch{fail(400,'Invalid backup JSON')}
 if(!payload||payload.schemaVersion!==1)fail(400,'Unsupported backup schema version');
 const exportedAt=restoreDate(payload.exportedAt,'export date');
 const active=restoreList(payload.recipes,'recipes',MAX_RESTORE_CARDS),archive=restoreList(payload.archive??payload.recentlyDeleted,'archived recipes',MAX_RESTORE_CARDS);
 if(active.length+archive.length>MAX_RESTORE_CARDS)fail(413,'Backup exceeds the 500-recipe restore limit');
 if(payload.archive&&payload.recentlyDeleted&&JSON.stringify(payload.archive)!==JSON.stringify(payload.recentlyDeleted))fail(400,'Backup archive aliases disagree');
 const rows=[],byId=new Map(),usedPaths=new Set(['recipes.json','recipes.md']),sources=new Set();let expired=0;
 for(const [records,archived] of [[active,false],[archive,true]])for(const raw of records){
  if(!raw||!isUuid(raw.id)||byId.has(raw.id))fail(400,'Invalid or duplicate recipe ID in backup');
  const created=restoreDate(raw.createdAt,'recipe creation date'),updated=restoreDate(raw.updatedAt,'recipe update date'),revision=int(raw.revision,'backup revision',1,2147483647);
  if(updated<created||created>exportedAt||updated>exportedAt)fail(400,'Backup recipe dates are inconsistent');
  let deleted=null;if(archived){deleted=restoreDate(raw.archivedAt??raw.deletedAt,'archive date');if(raw.deletedAt&&raw.archivedAt&&raw.deletedAt!==raw.archivedAt||deleted<created||deleted>updated||raw.expiresAt!==undefined&&raw.expiresAt!==new Date(Date.parse(deleted)+TRASH_DAYS*DAY).toISOString())fail(400,'Backup archive dates are inconsistent')}else if(raw.archivedAt||raw.deletedAt||raw.expiresAt)fail(400,'Active backup recipe has archive metadata');
  if(typeof raw.favorite!=='boolean'||typeof raw.disliked!=='boolean'||raw.favorite&&raw.disliked)fail(400,'Invalid backup rating');
  const doc=normalize(raw),skip=!!deleted&&deleted<=trashCutoff();
  if(enc.encode(JSON.stringify(doc)).length>MAX_JSON)fail(413,'Backup recipe document is too large');
  let source=null,item=null;if(doc.sourceItemKey){source=multiSource(doc.sourceUrl);item=doc.sourceItemKey;const identity=source+'\n'+item;if(sources.has(identity))fail(400,'Duplicate source item in backup');sources.add(identity)}
  let photo=null,type=null;
  if(raw.photo){
   const path=raw.photo.url,match=typeof path==='string'&&path.match(/^photos\/(.+)\.(jpg|png|webp)$/);
   if(!match||match[1]!==raw.id||!files.has(path)||usedPaths.has(path))fail(400,'Photo path or file missing from backup');
   photo=files.get(path);type=restorePhotoType(photo);
   if(type!==({jpg:'image/jpeg',png:'image/png',webp:'image/webp'})[match[2]])fail(400,'Backup photo type does not match file');
   usedPaths.add(path)
  }
  const r={id:raw.id,revision,created,updated,document:JSON.stringify(doc),photo,type,deleted,favorite:raw.favorite?1:0,disliked:raw.disliked?1:0,actor:'owner',skip,source,item,timesCooked:int(raw.timesCooked,'backup cook count',0,MAX_RESTORE_EVENTS),lastCookedAt:raw.lastCookedAt===null?null:restoreDate(raw.lastCookedAt,'last cooked date')};
  byId.set(r.id,r);if(skip)expired++;else rows.push(r)
 }
 if(files.size!==usedPaths.size)fail(400,'Unexpected unreferenced files in backup');
 const ids=new Set(),events=[],counts=new Map();
 for(const ev of restoreList(payload.cookEvents,'cook events',MAX_RESTORE_EVENTS)){
  if(!ev||!restoreKey(ev.eventId)||ids.has(ev.eventId)||!byId.has(ev.recipeId))fail(400,'Invalid or duplicate cook event in backup');
  ids.add(ev.eventId);const date=restoreDate(ev.cookedAt,'cook date'),r=byId.get(ev.recipeId);if(date<r.created||date>exportedAt||r.deleted&&date>r.deleted)fail(400,'Backup cook date is inconsistent');
  const c=counts.get(ev.recipeId)||{count:0,last:null};c.count++;if(!c.last||date>c.last)c.last=date;counts.set(ev.recipeId,c);
  if(!r.skip)events.push({eventId:ev.eventId,recipeId:ev.recipeId,cookedAt:date})
 }
 for(const r of byId.values()){const c=counts.get(r.id);if(r.timesCooked!==(c?.count??0)||r.lastCookedAt!==(c?.last??null))fail(400,'Backup cooking history and recipe counts disagree')}
 const tags=restoreList(payload.tags,'tags',5000).map(t=>str(t,'backup tag',60).toLowerCase());if(new Set(tags).size!==tags.length)fail(400,'Duplicate tag in backup');
 const tagSet=new Set(tags);for(const r of byId.values())for(const tag of JSON.parse(r.document).tags)tagSet.add(tag);
 if(tagSet.size>5000)fail(413,'Backup contains too many tags');
 const submissions=[],cleared=new Set(),submissionKeys=new Set();let ownershipPreserved=false;
 if(payload.recovery!==undefined){
  const meta=payload.recovery;if(!meta||meta.version!==1)fail(400,'Unsupported recovery metadata');
  const seen=new Set();
  for(const x of restoreList(meta.ownership,'ownership records',MAX_RESTORE_CARDS)){
   if(!x||!byId.has(x.recipeId)||seen.has(x.recipeId)||restoreActor(x.actor)!==x.actor)fail(400,'Invalid backup ownership metadata');
   seen.add(x.recipeId);byId.get(x.recipeId).actor=x.actor
  }
  if(seen.size!==byId.size)fail(400,'Backup ownership metadata is incomplete');ownershipPreserved=true;
  for(const key of restoreList(meta.clearedSubmissionKeys,'cleared submission keys',MAX_RESTORE_EVENTS)){if(!restoreKey(key)||cleared.has(key))fail(400,'Invalid backup submission tombstone');cleared.add(key)}
  for(const x of restoreList(meta.submissions,'submissions',MAX_RESTORE_EVENTS)){
   if(!x||!restoreKey(x.key)||!restoreDigest(x.digest)||!byId.has(x.recipeId)||submissionKeys.has(x.key)||cleared.has(x.key))fail(400,'Invalid or duplicate backup submission');
   submissionKeys.add(x.key);if(byId.get(x.recipeId).skip)cleared.add(x.key);else submissions.push({key:x.key,digest:x.digest,recipeId:x.recipeId})
  }
 }
 return {rows,expired,events,tags:[...tagSet],submissions,cleared:[...cleared],ownershipPreserved,exportedAt}
}
// awaiting-selection is the public display state of a processing intake with unselected options.
const restoreConflict="EXISTS(SELECT 1 FROM recipes) OR EXISTS(SELECT 1 FROM recipe_intake WHERE status NOT IN ('completed','failed'))";
async function restoreReady(env){return !(await first(env,'SELECT CASE WHEN '+restoreConflict+' THEN 1 ELSE 0 END AS blocked')).blocked}
// Use one transactional D1 batch. Chunk JSON values to a conservative bound
// (no thousands of individually bound parameters or unbounded SQL statements).
function restoreStatements(env,sql,values){
 let parts=[],size=2,out=[];
 const flush=()=>{if(parts.length){out.push(stmt(env,sql,'['+parts.join(',')+']'));parts=[];size=2}};
 for(const value of values){const encoded=JSON.stringify(value),length=enc.encode(encoded).length+1;if(parts.length&&size+length>400000)flush();parts.push(encoded);size+=length}flush();return out
}
async function restoreBackup(req,env,auth,mode){
 requireAuth(auth,true);if(auth.role!=='owner')fail(403,'Only the household owner can restore backups');sameOrigin(req);
 if(!['validate','apply'].includes(mode))fail(400,'Choose validate or apply restore mode');
 if(!['application/zip','application/octet-stream','application/x-zip-compressed'].includes((req.headers.get('Content-Type')||'').split(';')[0]))fail(415,'Upload an original Cookbook ZIP backup');
 const body=await readBounded(req,MAX_RESTORE),hash=await digest(body),data=parseRestore(zipReadStored(body)),ready=await restoreReady(env);
 const summary={validated:true,validationDigest:hash,canRestore:ready,exportedAt:data.exportedAt,active:data.rows.filter(r=>!r.deleted).length,archived:data.rows.filter(r=>r.deleted).length,expiredSkipped:data.expired,photos:data.rows.filter(r=>r.photo).length,cookEvents:data.events.length,tags:data.tags.length,ownershipPreserved:data.ownershipPreserved};
 if(mode==='validate')return json(summary);
 if(!await equal(req.headers.get('X-Restore-Confirm'),hash))fail(428,'Validate this exact backup and explicitly confirm before restoring');
 if(!ready)fail(409,'Restore requires an empty collection with no pending recipe requests; nothing was changed');
 if(!summary.active&&!summary.archived&&!data.tags.length)fail(400,'Backup has no recoverable recipes or tags');
 const staged=[];
 try{
  for(const r of data.rows){r.photoKey=r.photo?'restore/'+r.id+'/'+random(16):null;if(r.photo){staged.push(r.photoKey);await env.BUCKET.put(r.photoKey,r.photo,{httpMetadata:{contentType:r.type}})}}
  // Deliberately violate the required revision constraint if a concurrent write
  // won after the preliminary read. D1 rolls back this entire batch.
  const statements=[stmt(env,"INSERT INTO recipes (id,revision,created_at,updated_at,document) SELECT 'restore-guard',NULL,'','','' WHERE "+restoreConflict)];
  statements.push(...restoreStatements(env,"INSERT INTO recipes(id,revision,created_at,updated_at,document,photo_key,photo_type,created_by,favorite,disliked,deleted_at) SELECT json_extract(value,'$.id'),json_extract(value,'$.revision'),json_extract(value,'$.created'),json_extract(value,'$.updated'),json_extract(value,'$.document'),json_extract(value,'$.photoKey'),json_extract(value,'$.type'),json_extract(value,'$.actor'),json_extract(value,'$.favorite'),json_extract(value,'$.disliked'),json_extract(value,'$.deleted') FROM json_each(?)",data.rows.map(({photo,skip,source,item,timesCooked,lastCookedAt,...r})=>r)));
  statements.push(...restoreStatements(env,"INSERT INTO recipe_source_items(source_url,item_key,recipe_id) SELECT json_extract(value,'$.source'),json_extract(value,'$.item'),json_extract(value,'$.id') FROM json_each(?)",data.rows.filter(r=>r.source).map(({source,item,id})=>({source,item,id}))));
  statements.push(...restoreStatements(env,"INSERT INTO cook_events(event_id,recipe_id,cooked_at) SELECT json_extract(value,'$.eventId'),json_extract(value,'$.recipeId'),json_extract(value,'$.cookedAt') FROM json_each(?)",data.events));
  statements.push(...restoreStatements(env,"INSERT OR IGNORE INTO tag_catalog(tag) SELECT value FROM json_each(?)",data.tags));
  // Never resurrect an idempotency key the destination already permanently cleared.
  statements.push(...restoreStatements(env,"INSERT INTO recipes(id,revision,created_at,updated_at,document) SELECT 'restore-tombstone-guard',NULL,'','','' WHERE EXISTS(SELECT 1 FROM deleted_recipe_keys d JOIN json_each(?) j ON d.key=json_extract(j.value,'$.key'))",data.submissions));
  statements.push(...restoreStatements(env,"INSERT INTO submissions(key,digest,recipe_id) SELECT json_extract(value,'$.key'),json_extract(value,'$.digest'),json_extract(value,'$.recipeId') FROM json_each(?)",data.submissions));
  statements.push(...restoreStatements(env,"INSERT OR IGNORE INTO deleted_recipe_keys(key) SELECT value FROM json_each(?)",data.cleared));
  await env.DB.batch(statements)
 }catch(err){
  // If a remote commit had an ambiguous outcome, do not delete an object
  // referenced by a committed row. A failed verification intentionally leaks
  // an inaccessible random object rather than losing a recovered photo.
  for(const key of staged){try{if(!await first(env,'SELECT id FROM recipes WHERE photo_key=?',key))await env.BUCKET.delete(key)}catch{}}
  if(!await restoreReady(env))fail(409,'Restore destination changed; refresh and verify the collection before trying again');
  fail(409,'Restore could not be completed; no existing recipe was overwritten')
 }
 return json({...summary,restored:true},201)
}

function safeRecipeUrl(value){
 let u;try{u=new URL(value)}catch{fail(400,'Enter a valid recipe URL')};
 const h=u.hostname.toLowerCase().replace(/\.$/,'');
 if(u.protocol!=='https:'||u.username||u.password||u.port||!h.includes('.')||h.includes(':')||/^\d+\.\d+\.\d+\.\d+$/.test(h)||/(^|\.)(localhost|local|internal|home|lan|test|invalid|example|onion)$/.test(h)||h.endsWith('.chatgpt.site')||h.endsWith('.on.aws')||h.endsWith('.amazonaws.com')||h.endsWith('.cloudflareaccess.com'))fail(400,'Use a public HTTPS recipe page, not a private address');
 u.hash='';return u
}
function unescapeHtml(value){
 return String(value??'').replace(/<[^>]*>/g,' ').replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp|frac12|frac14|frac34);/gi,(_,x)=>{let named={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' ',frac12:'½',frac14:'¼',frac34:'¾'};if(x[0]==='#'){let n=x[1].toLowerCase()==='x'?parseInt(x.slice(2),16):Number(x.slice(1));return n>0&&n<=0x10ffff?String.fromCodePoint(n):''}return named[x.toLowerCase()]??''}).replace(/\s+/g,' ').trim()
}
function recipeNodes(node,out,depth=0){if(depth>25||out.length>10||!node||typeof node!=='object')return;if(Array.isArray(node)){for(const v of node)recipeNodes(v,out,depth+1);return}let types=[node['@type']].flat();if(types.some(t=>typeof t==='string'&&t.split('/').at(-1)==='Recipe'))out.push(node);if(node['@graph'])recipeNodes(node['@graph'],out,depth+1);if(node.mainEntity&&typeof node.mainEntity==='object')recipeNodes(node.mainEntity,out,depth+1)}
function extractDuration(x){if(typeof x!=='string')return null;let m=x.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);if(!m||!m.slice(1).some(Boolean))return null;return Math.round(Number(m[1]||0)*1440+Number(m[2]||0)*60+Number(m[3]||0)+Number(m[4]||0)/60)}
function convertDirections(value,out=[]){if(Array.isArray(value)){for(let i of value)convertDirections(i,out)}else if(value&&typeof value==='object'){if(value.itemListElement)convertDirections(value.itemListElement,out);else if(value.text)convertDirections(value.text,out)}else if(typeof value==='string'){let t=unescapeHtml(value).replace(/(^|\s)(\d+(?:\.\d+)?)\s*°?\s*C\b/gi,(_,space,c)=>space+Math.round(Number(c)*9/5+32)+'°F');if(t)out.push(t.slice(0,4000))}return out}
const FRACTIONS={'⅛':.125,'¼':.25,'⅓':1/3,'⅜':.375,'½':.5,'⅝':.625,'⅔':2/3,'¾':.75,'⅞':.875};
const ALIASES=[
[/^(?:fluid\s+ounces?|fl\.?\s*oz\.?)\b/i,'fl oz',1],[/^(?:tablespoons?|tbsps?\.?|tbsp\.?|T\.)\b/i,'tbsp',1],[/^(?:teaspoons?|tsps?\.?|tsp\.?)\b/i,'tsp',1],[/^(?:cups?|c\.)\b/i,'cup',1],[/^(?:pounds?|lbs?\.?)\b/i,'lb',1],[/^(?:ounces?|oz\.?)\b/i,'oz',1],[/^(?:pints?|pt\.?)\b/i,'pt',1],[/^(?:quarts?|qt\.?)\b/i,'qt',1],[/^(?:gallons?|gal\.?)\b/i,'gal',1],[/^(?:cloves?)\b/i,'clove',1],[/^(?:slices?)\b/i,'slice',1],[/^(?:cans?)\b/i,'can',1],[/^(?:packages?|pkgs?\.?)\b/i,'package',1],[/^(?:pinches?|pinch)\b/i,'pinch',1],[/^(?:dashes?|dash)\b/i,'dash',1],[/^(?:kilograms?|kg)\b/i,'lb',2.2046226],[/^(?:grams?|g)\b/i,'oz',.03527396],[/^(?:milliliters?|millilitres?|ml)\b/i,'fl oz',.033814],[/^(?:liters?|litres?|l)\b/i,'qt',1.056688]]; 
function importedIngredient(value){
 let original=unescapeHtml(value),t=original.replace(/(\d)([⅛¼⅓⅜½⅝⅔¾⅞])/g,'$1 $2');
 if(!t)return null;
 if(/^\d+(?:\.\d+)?\s*(?:[-–—]|to)\s*\d/.test(t))return {name:original,quantity:null,unit:'',note:'Source uses a range; review manually.'};
 let n=null,m=t.match(/^(\d+)(?:\s+(\d+)\/(\d+))?(?:\s*([⅛¼⅓⅜½⅝⅔¾⅞]))?\s+/);
 if(m){n=Number(m[1])+(m[2]?Number(m[2])/Number(m[3]):0)+(m[4]?FRACTIONS[m[4]]:0);t=t.slice(m[0].length)}
 else if((m=t.match(/^(\d+)\/(\d+)\s*/))){n=Number(m[1])/Number(m[2]);t=t.slice(m[0].length)}
 else if((m=t.match(/^([⅛¼⅓⅜½⅝⅔¾⅞])\s*/))){n=FRACTIONS[m[1]];t=t.slice(m[0].length)}
 else if((m=t.match(/^(\d+(?:\.\d+)?)\s*/))){n=Number(m[1]);t=t.slice(m[0].length)}
 if(n===null||!Number.isFinite(n)||!t.trim())return {name:original,quantity:null,unit:'',note:'Review source quantity.'};
 if(/^\(/.test(t))return {name:original,quantity:null,unit:'',note:'Source uses a package size; review manually.'};
 let unit='each',note='';for(let [re,u,factor]of ALIASES){let z=t.match(re);if(z){unit=u;t=t.slice(z[0].length).replace(/^\s*\.?(?:\s+of\s+)?\s*/,'');n=Math.round(n*factor*1000000)/1000000;if(factor!==1)note='Approximate imperial conversion from source: '+original;break}}
 return {name:t.trim()||original,quantity:n,unit,...(note?{note}:{})}
}
function importedNumber(x,key){if(typeof x==='number'&&Number.isFinite(x))return x;if(typeof x!=='string')return null;let t=unescapeHtml(x);if(!/^\s*\d+(?:\.\d+)?\s*(?:kcal|calories?|grams?|g|kj|mg)?\s*$/i.test(t))return null;let n=parseFloat(t);if(/\bkj$/i.test(t)&&key==='calories')n/=4.184;if(/mg$/i.test(t)&&key!=='calories')n/=1000;return Math.round(n*100)/100}
function extractRecipeHtml(html,source){
 let nodes=[];for(const match of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)){try{recipeNodes(JSON.parse(match[1]),nodes)}catch{}}
 if(!nodes.length)fail(422,'Recipe data was not found on this page. Keep the source link and enter the recipe manually.');
 const r=nodes[0],parts=[r.recipeCategory,r.recipeCuisine,r.keywords].flat(Infinity).filter(v=>typeof v==='string').flatMap(v=>v.split(',')).map(unescapeHtml).filter(Boolean);
 let rawYield=[r.recipeYield].flat()[0];let m=String(rawYield??'').match(/^\s*(\d+)\b/);let servings=m?Number(m[1]):null;if(servings!==null&&(servings<1||servings>1000))servings=null;
 let author=[r.author].flat().filter(Boolean).map(a=>unescapeHtml(typeof a==='string'?a:a.name)).filter(Boolean).join(', ');
 const nutrition=r.nutrition||{},macrosPerServing={calories:importedNumber(nutrition.calories,'calories'),protein:importedNumber(nutrition.proteinContent,'protein'),fat:importedNumber(nutrition.fatContent,'fat'),carbs:importedNumber(nutrition.carbohydrateContent,'carbs')};
 const ingredients=Array.isArray(r.recipeIngredient)?r.recipeIngredient.map(importedIngredient).filter(Boolean).slice(0,150):[];
 const directions=convertDirections(r.recipeInstructions).slice(0,100);
 let prep=extractDuration(r.prepTime),cook=extractDuration(r.cookTime),total=extractDuration(r.totalTime);if(prep===null&&cook!==null&&total!==null&&total>=cook)prep=total-cook;if(cook===null&&prep!==null&&total!==null&&total>=prep)cook=total-prep;
 const notes='Imported source-listed nutrition; verify serving size and assumptions before saving. Missing values must be completed manually.';
 let warnings=[];if(!ingredients.length||!directions.length)warnings.push('Some recipe details were missing. Complete them manually.');if(Object.values(macrosPerServing).some(x=>x===null))warnings.push('Some nutrition values were missing. Enter them yourself; none were invented.');if(ingredients.some(i=>i.quantity===null||i.note))warnings.push('Review unscaled quantities and imperial conversions.');if(!servings||prep===null||cook===null)warnings.push('Check serving count and prep/cook times.');
 return {draft:{title:unescapeHtml(r.name).slice(0,180),servings,prepMinutes:prep,cookMinutes:cook,tags:[...new Set(parts.map(t=>t.toLowerCase().slice(0,60)))].slice(0,30),ingredients,directions,macrosPerServing,macroNotes:notes,notes:'',sourceUrl:source,sourceAttribution:author||new URL(source).hostname,photo:null},warnings};
}
const isUuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
function intakeSource(value){
 const u=safeRecipeUrl(value);
 for(const k of [...u.searchParams.keys()]){if(/^(token|access_token|key|secret|auth|password|signature|sig|api_key)$/i.test(k))fail(400,'Remove private access parameters from the recipe URL');if(/^utm_/i.test(k)||/^(fbclid|gclid)$/i.test(k)||(/^(?:www\.)?(?:x|twitter)\.com$/i.test(u.hostname)&&/^(s|t)$/i.test(k)))u.searchParams.delete(k)}
 if(/^(?:www\.)?(?:x|twitter)\.com$/i.test(u.hostname))u.hostname='x.com';
 if(u.href.length>2048)fail(400,'Recipe URL is too long');return u.href
}
// The trusted hosting operator pins one endpoint. Owner UI input never expands egress.
function validWebhookUrl(v,env){
 if(!env.INTAKE_WEBHOOK_URL)fail(503,'Recipe Bot integration is not enabled in the hosting runtime');
 const parse=value=>{let u;try{u=new URL(value)}catch{fail(400,'Enter the runtime-approved HTTPS webhook URL')};
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.href.length>2048||u.hostname.endsWith('.'))fail(400,'Enter the runtime-approved HTTPS webhook URL');
 safeRecipeUrl(u.href);return u.href};
 const approved=parse(env.INTAKE_WEBHOOK_URL),candidate=parse(v);
 if(candidate!==approved)fail(400,'Enter the exact runtime-approved HTTPS webhook URL');
 return candidate
}
async function intakeCryptKey(env){const hex=env.INTAKE_CONFIG_KEY;if(!/^[a-f0-9]{64}$/.test(hex||''))fail(503,'Recipe Bot connection is not configured');return crypto.subtle.importKey('raw',Uint8Array.from(hex.match(/../g),n=>parseInt(n,16)),'AES-GCM',false,['encrypt','decrypt'])}
async function readIntakeConfig(env){const c=await first(env,'SELECT webhook_url,encrypted_key,iv FROM recipe_intake_config WHERE singleton=1');if(!c)return null;try{validWebhookUrl(c.webhook_url,env);return c}catch{return null}}
async function tagCatalog(env){
 return all(env,"SELECT c.tag,(SELECT COUNT(*) FROM recipes r WHERE r.deleted_at IS NULL AND EXISTS (SELECT 1 FROM json_each(r.document,'$.tags') t WHERE t.value=c.tag)) AS recipeCount FROM tag_catalog c ORDER BY c.tag COLLATE NOCASE")
}
async function adminTags(req,env,auth,m){
 requireAuth(auth,true);if(auth.role!=='owner')fail(403,'Only the household owner can manage tags');
 if(m==='GET')return json({tags:await tagCatalog(env)});
 if(m!=='POST')fail(405,'Method not allowed');
 const body=await readJson(req,8192);
 if(body?.action==='add'){
  if(!Array.isArray(body.tags)||!body.tags.length||body.tags.length>100)fail(400,'Enter between 1 and 100 tags');
  const tags=[...new Set(body.tags.map(x=>str(x,'tag',60).toLowerCase()))];
  const result=await run(env,"INSERT OR IGNORE INTO tag_catalog(tag) SELECT value FROM json_each(?)",JSON.stringify(tags));
  return json({added:result.meta.changes,tags:await tagCatalog(env)})
 }
 if(body?.action&&body.action!=='remove')fail(400,'Invalid tag action');
 const tag=str(body?.tag,'tag',60).toLowerCase();
 // A single atomic SQL update removes the exact tag without rewriting other fields.
 // Increment revisions so an already-open edit cannot silently restore a removed tag.
 const [result]=await env.DB.batch([stmt(env,`UPDATE recipes AS r SET document=json_set(r.document,'$.tags',json((SELECT json_group_array(t.value) FROM json_each(r.document,'$.tags') t WHERE t.value<>?))),revision=revision+1,updated_at=? WHERE EXISTS (SELECT 1 FROM json_each(r.document,'$.tags') t WHERE t.value=?)`,tag,new Date().toISOString(),tag),stmt(env,'DELETE FROM tag_catalog WHERE tag=?',tag)]);
 return json({removedFrom:result.meta.changes,tags:await tagCatalog(env)})
}
// Household bulk actions use explicit IDs and revisions. The materialized plan and
// all-or-none guard prevent stale selections or invalid tags from changing any row.
async function bulkRecipes(req,env,auth){
 requireAuth(auth,true);sameOrigin(req);
 const d=await readJson(req,128*1024),action=d?.action;
 if(!['add-tags','remove-tags','favorite','unfavorite','delete'].includes(action))fail(400,'Invalid bulk action');
 if(action==='delete'&&auth.role!=='owner')fail(403,'Only the household owner can archive recipes in bulk');
 if(!Array.isArray(d.recipes)||!d.recipes.length||d.recipes.length>500)fail(400,'Select between 1 and 500 recipes');
 const selected=d.recipes.map(x=>{if(!x||!isUuid(x.id)||!Number.isSafeInteger(x.revision)||x.revision<1)fail(400,'Invalid selected recipe');return {id:x.id,revision:x.revision}});
 if(new Set(selected.map(x=>x.id)).size!==selected.length)fail(400,'Duplicate recipe selection');
 const tagAction=action==='add-tags'||action==='remove-tags';let tags=[];
 if(tagAction){if(!Array.isArray(d.tags)||!d.tags.length||d.tags.length>30)fail(400,'Select between 1 and 30 existing tags');tags=[...new Set(d.tags.map(x=>str(x,'tag',60).toLowerCase()))]}
 const ts=new Date().toISOString();
 const tagSQL=action==='add-tags'?"(SELECT json_group_array(value) FROM (SELECT value FROM json_each(r.document,'$.tags') UNION ALL SELECT t.value FROM json_each(?) t WHERE NOT EXISTS (SELECT 1 FROM json_each(r.document,'$.tags') e WHERE e.value=t.value)))":action==='remove-tags'?"(SELECT json_group_array(t.value) FROM json_each(r.document,'$.tags') t WHERE t.value NOT IN (SELECT value FROM json_each(?)))":"json_extract(r.document,'$.tags')";
 const set=tagAction?"document=json_set(document,'$.tags',json((SELECT tags FROM plan WHERE plan.id=recipes.id))),revision=revision+1,updated_at=?":action==='delete'?"deleted_at=?,revision=revision+1,updated_at=?":action==='favorite'?"favorite=1,disliked=0,revision=revision+1,updated_at=?":"favorite=0,revision=revision+1,updated_at=?";
 const q=`WITH selected AS MATERIALIZED (SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.revision') AS revision FROM json_each(?)),
 plan AS MATERIALIZED (SELECT r.id,${tagSQL} AS tags FROM recipes r JOIN selected s ON r.id=s.id AND r.revision=s.revision WHERE r.deleted_at IS NULL),
 valid AS MATERIALIZED (SELECT COUNT(*) AS n FROM plan WHERE json_array_length(tags)<=30)
 UPDATE recipes SET ${set} WHERE id IN (SELECT id FROM plan) AND (SELECT n FROM valid)=?${tagAction?" AND NOT EXISTS (SELECT 1 FROM json_each(?) t WHERE NOT EXISTS (SELECT 1 FROM tag_catalog c WHERE c.tag=t.value))":""}`;
 const args=[JSON.stringify(selected),...(tagAction?[JSON.stringify(tags)]:[]),...(action==='delete'?[ts,ts]:[ts]),selected.length,...(tagAction?[JSON.stringify(tags)]:[])];
 const result=await run(env,q,...args);
 if(result.meta.changes!==selected.length)fail(409,'Nothing was changed. Refresh your selection; a recipe or tag may have changed, or a recipe would exceed 30 tags.');
 return json({updated:selected.length,action,...(action==='delete'?{recoverable:true,expiresAt:new Date(Date.parse(ts)+TRASH_DAYS*DAY).toISOString()}:{})})
}
async function intakeConfig(req,env,auth,m){
 requireAuth(auth,true);if(auth.role!=='owner')fail(403,'Only the household owner can configure Recipe Bot');
 if(m==='GET')return json({configured:!!(await readIntakeConfig(env))});
 if(m==='DELETE'){await run(env,'DELETE FROM recipe_intake_config WHERE singleton=1');return json({configured:false})}
 if(m!=='POST')fail(405,'Method not allowed');
 const d=await readJson(req,8192),webhookUrl=validWebhookUrl(d.url,env),secret=typeof d.senderKey==='string'?d.senderKey.trim():'';
 if(secret.length<16||secret.length>1024||/[\r\n]/.test(secret))fail(400,'Enter the sender key from your webhook routine');
 const key=await intakeCryptKey(env),iv=crypto.getRandomValues(new Uint8Array(12)),encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(webhookUrl)},key,enc.encode(secret));
 await run(env,'INSERT INTO recipe_intake_config VALUES (1,?,?,?,?) ON CONFLICT(singleton) DO UPDATE SET webhook_url=excluded.webhook_url,encrypted_key=excluded.encrypted_key,iv=excluded.iv,updated_at=excluded.updated_at',webhookUrl,b64(new Uint8Array(encrypted)),b64(iv),new Date().toISOString());
 return json({configured:true})
}
async function sendIntakeWebhook(env,body){
 const c=await readIntakeConfig(env);if(!c)return {ok:false,code:'not-configured'};
 try{const url=validWebhookUrl(c.webhook_url,env),key=await intakeCryptKey(env),secret=dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(c.iv),additionalData:enc.encode(url)},key,unb64(c.encrypted_key)));
 const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+secret,'X-Automation-Key':secret},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(12000)});
 return {ok:r.status===200,code:r.status===200?'accepted':'webhook-http-'+r.status}
 }catch{return {ok:false,code:'webhook-delivery-unconfirmed'}}
}
function intakeMaterial(r){return {id:r.id,kind:r.kind||'url',url:r.kind==='photo'?null:r.source_url,...(r.kind==='photo'?{pageCount:r.page_count,sourceNote:r.source_note??null}:{}),status:r.status==='processing'&&r.options_json&&!r.selection_json?'awaiting-selection':r.status,submittedAt:r.submitted_at,updatedAt:r.updated_at,recipeId:r.recipe_id??null,reviewedAt:r.reviewed_at??null,detail:r.detail??null}}
async function findSourceRecipe(env,source){const exact=await first(env,"SELECT id FROM recipes WHERE deleted_at IS NULL AND json_extract(document,'$.sourceUrl')=? AND json_extract(document,'$.sourceItemKey') IS NULL LIMIT 1",source);if(exact)return exact;const rows=await all(env,"SELECT id,json_extract(document,'$.sourceUrl') AS source FROM recipes WHERE deleted_at IS NULL AND json_extract(document,'$.sourceUrl') IS NOT NULL AND json_extract(document,'$.sourceItemKey') IS NULL");return rows.find(r=>canonicalSource(r.source)===canonicalSource(source))||null}
async function dispatchIntake(env,row,ctx){
 const payload=row.kind==='photo'?{version:1,kind:'recipe-photo-intake',submissionId:row.id,pageCount:row.page_count,submittedAt:row.submitted_at}:{version:1,kind:'recipe-intake',submissionId:row.id,url:row.source_url,submittedAt:row.submitted_at};
 const result=await sendIntakeWebhook(env,payload);
 if(result.ok)await run(env,"UPDATE recipe_intake SET status='dispatched',detail=NULL,updated_at=? WHERE id=? AND status='queued'",new Date().toISOString(),row.id);
 else{const ts=new Date().toISOString();await run(env,"UPDATE recipe_intake SET detail=?,updated_at=? WHERE id=? AND status='queued'","Delivery not confirmed ("+result.code+"). Do not resubmit; support will review.",ts,row.id);
 await notifyIntakeSubmitter(env,row,'Recipe request delivery was not confirmed. Check the cookbook for details.').catch(()=>{});
 await recordSaveFailure(env,{kind:'recipe-intake-failure',id:row.id,timestamp:ts,operation:'intake',origin:'household-app',status:502,reason:'Recipe Bot webhook delivery not confirmed: '+result.code,submissionId:row.id,errorType:'WebhookDelivery'},ctx,false)}
}
const MAX_SCAN_BYTES=20*1024*1024,MAX_SCAN_PAGES=5;
async function cleanupIntakePhotos(env,id){
 await env.DB.batch([stmt(env,'INSERT OR IGNORE INTO recipe_photo_cleanup(photo_key) SELECT object_key FROM recipe_intake_photos WHERE submission_id=?',id),stmt(env,'DELETE FROM recipe_intake_photos WHERE submission_id=?',id)]);
 await cleanTrashPhotos(env)
}
async function expireIntakePhotos(env,ctx){
 const cutoff=new Date(now()-DAY).toISOString(),rows=await all(env,"SELECT DISTINCT i.id,i.status FROM recipe_intake i JOIN recipe_intake_photos p ON p.submission_id=i.id WHERE i.kind='photo' AND (i.status IN ('completed','failed') OR i.submitted_at<=?) LIMIT 12",cutoff);
 for(const row of rows){
  if(!['completed','failed'].includes(row.status)){
   const ts=new Date().toISOString(),r=await run(env,"UPDATE recipe_intake SET status='failed',detail='Recipe photos expired; please submit again',updated_at=? WHERE id=? AND status IN ('queued','dispatched','processing') AND submitted_at<=?",ts,row.id,cutoff);
   if(r.meta.changes)await recordSaveFailure(env,{kind:'recipe-intake-failure',id:crypto.randomUUID(),timestamp:ts,operation:'intake',origin:'household-app',status:408,reason:'Recipe photos expired; please submit again',submissionId:row.id,errorType:'RecipeIntake'},ctx,true)
  }
  await cleanupIntakePhotos(env,row.id)
 }
}
// All intake reservations are made by a single conditional SQL insert. A
// preliminary count is only a UX optimization; it is not the security boundary.
const INTAKE_PENDING_LIMIT=12,INTAKE_ACTOR_HOURLY=8,INTAKE_HOUSEHOLD_HOURLY=40;
const intakeQuotaSQL="(SELECT COUNT(*) FROM recipe_intake WHERE status IN ('queued','dispatched','processing'))<? AND (SELECT COUNT(*) FROM recipe_intake WHERE actor=? AND submitted_at>?)<? AND (SELECT COUNT(*) FROM recipe_intake WHERE submitted_at>?)<?";
function intakeQuotaArgs(actor,t=now()){const cutoff=new Date(t-3600000).toISOString();return [INTAKE_PENDING_LIMIT,actor,cutoff,INTAKE_ACTOR_HOURLY,cutoff,INTAKE_HOUSEHOLD_HOURLY]}
async function checkIntakeQuota(env,actor){const allowed=await first(env,'SELECT '+intakeQuotaSQL+' AS allowed',...intakeQuotaArgs(actor));if(!allowed?.allowed)fail(429,'Recipe submission limit reached; try again later')}
async function queuePhotoIntake(req,env,auth,ctx){
 requireAuth(auth,true);
 if(!(await readIntakeConfig(env)))fail(503,'Recipe Bot connection is not configured yet. Manual entry is still available.');
 const ct=req.headers.get('Content-Type')||'';if(!ct.includes('multipart/form-data'))fail(415,'Upload recipe photos using the photo picker');
 const body=await readBounded(req,MAX_SCAN_BYTES+65536);let form;try{form=await new Response(body,{headers:{'Content-Type':ct}}).formData()}catch{fail(400,'Invalid recipe photo upload')}
 const files=form.getAll('photos');if(!files.length||files.length>MAX_SCAN_PAGES||files.some(f=>typeof f==='string'))fail(400,'Choose 1 to 5 recipe photos');
 const sourceNote=str(form.get('sourceNote')||'','recipe source note',300,true)||null;
 let scans=[],total=0;for(const file of files){const photo=await validatePhoto(file);total+=photo.b.length;if(total>MAX_SCAN_BYTES)fail(413,'Total recipe photos must be 20 MB or less');scans.push(photo)}
 if(new Set(scans.map(p=>p.digest)).size!==scans.length)fail(400,'Remove duplicate pages from this recipe upload');
 const source='photo:'+await digest(scans.map(p=>p.digest).join('|'));
 await expireIntakePhotos(env,ctx);await purgeExpiredTrash(env);
 const duplicate=await first(env,"SELECT * FROM recipe_intake WHERE source_url=? AND status IN ('queued','dispatched','processing')",source);if(duplicate)return json({submission:intakeMaterial(duplicate),duplicate:true},200);
 const previous=await first(env,"SELECT i.recipe_id,r.deleted_at FROM recipe_intake i JOIN recipes r ON r.id=i.recipe_id WHERE i.source_url=? AND i.status='completed' ORDER BY i.updated_at DESC LIMIT 1",source);
 if(previous){if(previous.deleted_at)fail(409,'This recipe is in the Archive. Open Settings → Archive to restore it.');return json({existing:true,recipeId:previous.recipe_id},200)}
 await checkIntakeQuota(env,auth.actor);
 const id=crypto.randomUUID(),ts=new Date().toISOString(),keys=[];
 // Store only private objects. The authenticated job endpoints never expose a public object URL.
 try{
  for(let i=0;i<scans.length;i++){const key='intake/'+id+'/'+String(i+1);await env.BUCKET.put(key,scans[i].b,{httpMetadata:{contentType:scans[i].type}});keys.push(key)}
  const [inserted]=await env.DB.batch([stmt(env,"INSERT OR IGNORE INTO recipe_intake (id,source_url,actor,status,submitted_at,updated_at,kind,source_note,page_count,requester_session) SELECT ?,?,?,'queued',?,?,'photo',?,?,? WHERE "+intakeQuotaSQL,id,source,auth.actor,ts,ts,sourceNote,scans.length,auth.hash,...intakeQuotaArgs(auth.actor)),...scans.map((photo,i)=>stmt(env,'INSERT INTO recipe_intake_photos SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM recipe_intake WHERE id=?)',id,i+1,keys[i],photo.type,photo.b.length,id))]);
  if(!inserted.meta.changes){await checkIntakeQuota(env,auth.actor);fail(409,'Recipe request changed; reload')}
 }catch(e){for(const key of keys)await env.BUCKET.delete(key).catch(()=>{});const prior=await first(env,"SELECT * FROM recipe_intake WHERE source_url=? AND status IN ('queued','dispatched','processing')",source);if(prior)return json({submission:intakeMaterial(prior),duplicate:true},200);throw e}
 const row=await first(env,'SELECT * FROM recipe_intake WHERE id=?',id),promise=dispatchIntake(env,row,ctx).catch(()=>console.error('recipe-photo-intake dispatch failed'));if(ctx?.waitUntil)ctx.waitUntil(promise);else await promise;
 return json({submission:intakeMaterial(row)},202)
}
async function intakePhotoSource(req,env,auth,id,page=null){
 requireAuth(auth);if(!auth.bot)fail(403,'Recipe Bot access required');
 const row=await first(env,"SELECT * FROM recipe_intake WHERE id=? AND kind='photo' AND status='processing' AND submitted_at>?",id,new Date(now()-DAY).toISOString());if(!row)fail(404,'Claimed recipe photos are no longer available');
 if(page==null){const photos=await all(env,'SELECT page,content_type,bytes FROM recipe_intake_photos WHERE submission_id=? ORDER BY page',id);return json({submissionId:id,sourceNote:row.source_note??null,photos:photos.map(p=>({page:p.page,contentType:p.content_type,bytes:p.bytes,path:'/api/intake/'+id+'/photos/'+p.page}))})}
 const p=await first(env,'SELECT object_key,content_type FROM recipe_intake_photos WHERE submission_id=? AND page=?',id,page);if(!p)fail(404,'Recipe photo page not found');const file=await env.BUCKET.get(p.object_key);if(!file)fail(404,'Recipe photo page not found');return new Response(file.body,{headers:{...SEC,'Content-Type':p.content_type,'Cache-Control':'private, no-store'}})
}
const multiSource=v=>canonicalSource(intakeSource(v));
async function sourceItem(env,source,key){
 return first(env,'SELECT r.* FROM recipe_source_items s JOIN recipes r ON r.id=s.recipe_id WHERE s.source_url=? AND s.item_key=?',multiSource(source),key)
}
async function richIntakeMaterial(env,row){
 const base=intakeMaterial(row);if(!row.options_json)return base;
 const options=JSON.parse(row.options_json),selected=row.selection_json?JSON.parse(row.selection_json):null;
 const results=await all(env,'SELECT item_key,recipe_id,failure_code FROM recipe_intake_results WHERE submission_id=?',row.id);
 const indexed=new Map(results.map(r=>[r.item_key,r]));
 const choices=await Promise.all(options.map(async o=>{const prior=await sourceItem(env,row.source_url,o.key),result=indexed.get(o.key);return {...o,selected:selected?.includes(o.key)??false,existingRecipeId:prior&&!prior.deleted_at?prior.id:null,inTrash:!!prior?.deleted_at,archivedRecipeId:prior?.deleted_at&&prior.deleted_at>trashCutoff()?prior.id:null,archivedRevision:prior?.deleted_at&&prior.deleted_at>trashCutoff()?prior.revision:null,recipeId:result?.recipe_id??null,failureCode:result?.failure_code??null}}));
 return {...base,options:choices,selection: selected,results:choices.filter(c=>c.selected&&(c.recipeId||c.failureCode)),recipeIds:choices.filter(c=>c.recipeId).map(c=>c.recipeId)}
}
async function finalizeMulti(env,id){
 const row=await first(env,'SELECT * FROM recipe_intake WHERE id=?',id);
 if(!row?.selection_json||row.status!=='processing')return row;
 const selected=JSON.parse(row.selection_json),results=await all(env,'SELECT recipe_id,item_key,failure_code FROM recipe_intake_results WHERE submission_id=?',id);
 const used=results.filter(r=>selected.includes(r.item_key));
 if(used.length===selected.length){
  const good=used.filter(r=>r.recipe_id),bad=used.length-good.length,ts=new Date().toISOString();
  await run(env,"UPDATE recipe_intake SET status=?,recipe_id=?,updated_at=?,detail=? WHERE id=? AND status='processing'",good.length?'completed':'failed',good[0]?.recipe_id??null,ts,bad?'Saved '+good.length+' of '+used.length+' selected recipes. Some could not be added.':null,id);
 }
 return first(env,'SELECT * FROM recipe_intake WHERE id=?',id)
}
async function associateMulti(env,row,key,recipeId){
 if(!row)return;
 const result=await first(env,'SELECT * FROM recipe_intake_results WHERE submission_id=? AND item_key=?',row.id,key);
 if(result&&result.recipe_id!==recipeId)fail(409,'Selected recipe has already reached a different outcome');
 if(!result)await run(env,'INSERT OR IGNORE INTO recipe_intake_results (submission_id,item_key,recipe_id) VALUES (?,?,?)',row.id,key,recipeId);
 await finalizeMulti(env,row.id);
}
async function insertMultiRecipe(req,env,auth,ctx,key,parsed,photo){
 const itemKey=parsed.d.sourceItemKey,source=multiSource(parsed.d.sourceUrl);
 if(!source)fail(400,'Multiple recipe items require a public source URL');
 let parent=null;
 if(key.startsWith('multi:')){
  const match=key.match(/^multi:([a-f0-9-]{36}):(m\d{2}-r\d{2})$/);
  if(!match||!isUuid(match[1])||match[2]!==itemKey)fail(400,'Use the exact selected item idempotency key');
  parent=await first(env,'SELECT * FROM recipe_intake WHERE id=?',match[1]);
  if(!parent?.selection_json||!JSON.parse(parent.selection_json).includes(itemKey)||multiSource(parent.source_url)!==source)fail(409,'Recipe is not an authorized selected item');
  const result=await first(env,'SELECT * FROM recipe_intake_results WHERE submission_id=? AND item_key=?',parent.id,itemKey);
  if(result?.failure_code)fail(409,'Selected item already failed; start a new request to retry');
  if(parent.status!=='processing'&&!result?.recipe_id)fail(409,'Selection is not active');
 }
 const prior=await first(env,'SELECT recipe_id FROM submissions WHERE key=?',key);
 if(prior){const r=await first(env,recipeStats+' WHERE r.id=?',prior.recipe_id);if(!r||r.deleted_at)fail(409,'Original submission is archived or cleared');const d=JSON.parse(r.document);if(d.sourceItemKey!==itemKey||multiSource(d.sourceUrl)!==source)fail(409,'Idempotency key belongs to another recipe');await associateMulti(env,parent,itemKey,r.id);return json(material(r,auth),200,{'ETag':'"'+r.revision+'"'})}
 const existing=await sourceItem(env,source,itemKey);
 if(existing){if(existing.deleted_at)fail(409,'This selected recipe is in the Archive. Restore the original card.');await associateMulti(env,parent,itemKey,existing.id);const r=await first(env,recipeStats+' WHERE r.id=?',existing.id);return json(material(r,auth),200,{'ETag':'"'+r.revision+'"'})}
 if(parsed.d.photo&&!photo)fail(400,'Photo metadata requires a photo on creation');
 if(photo&&!parsed.d.photo)parsed.d.photo={origin:'personal',alt:parsed.d.title};
 const digestValue=await digest(JSON.stringify(parsed.d)+'|'+(photo?.digest||''));enrichRecipe(parsed.d,(await tagCatalog(env)).map(x=>x.tag));
 const id=crypto.randomUUID(),ts=new Date().toISOString(),pk=photo?id+'/'+random(16):null;
 if(photo)await env.BUCKET.put(pk,photo.b,{httpMetadata:{contentType:photo.type}});
 try{
  const doc=JSON.stringify(parsed.d),statements=[
   stmt(env,"INSERT INTO recipes (id,revision,created_at,updated_at,document,photo_key,photo_type,created_by) VALUES (?,?,?,?,json_set(?,'$.tags',json((SELECT json_group_array(value) FROM json_each(?,'$.tags') WHERE value IN (SELECT tag FROM tag_catalog)))),?,?,?)",id,1,ts,ts,doc,doc,pk,photo?.type??null,parent?.actor??auth.actor),
   stmt(env,'INSERT INTO submissions VALUES (?,?,?)',key,digestValue,id),
   stmt(env,'INSERT INTO recipe_source_items VALUES (?,?,?)',source,itemKey,id)
  ];
  if(parent)statements.push(stmt(env,'INSERT INTO recipe_intake_results (submission_id,item_key,recipe_id) VALUES (?,?,?)',parent.id,itemKey,id));
  await env.DB.batch(statements)
 }catch(e){if(pk)await env.BUCKET.delete(pk).catch(()=>{});const prior=await sourceItem(env,source,itemKey);if(prior&&!prior.deleted_at){await associateMulti(env,parent,itemKey,prior.id);const r=await first(env,recipeStats+' WHERE r.id=?',prior.id);return json(material(r,auth),200,{'ETag':'"'+r.revision+'"'})}throw e}
 if(parent)await finalizeMulti(env,parent.id);
 const r=await first(env,recipeStats+' WHERE r.id=?',id);const notify=notifyNew(env,material(r),auth.hash).catch(()=>{});if(ctx?.waitUntil)ctx.waitUntil(notify);else await notify;
 return json(material(r,auth),201,{'ETag':'"1"','Location':'/api/recipes/'+id})
}
async function handleMultiIntake(req,env,auth,m,id,action,ctx){
 const row=await first(env,'SELECT * FROM recipe_intake WHERE id=? AND kind=?',id,'url');if(!row)fail(404,'URL submission not found');
 if(action==='options'){
  if(!auth.bot)fail(403,'Recipe Bot access required');if(m!=='POST')fail(405,'Method not allowed');
  const d=await readJson(req,8192);if(!Array.isArray(d.options)||d.options.length<2||d.options.length>10)fail(400,'Provide 2 to 10 distinct recipe choices');
  const options=d.options.map(o=>({key:validatedSourceKey(o?.key),title:str(o?.title,'recipe title',180),detail:str(o?.detail??'','recipe detail',160,true)||''}));if(new Set(options.map(o=>o.key)).size!==options.length)fail(400,'Recipe choices must have unique keys');
  const payload=JSON.stringify(options);
  if(row.options_json){if(row.options_json!==payload)fail(409,'Recipe choices already recorded');return json({submission:await richIntakeMaterial(env,row)})}
  if(row.status!=='processing')fail(409,'URL submission has not been claimed');
  const result=await run(env,"UPDATE recipe_intake SET options_json=?,updated_at=?,detail=NULL WHERE id=? AND status='processing' AND options_json IS NULL",payload,new Date().toISOString(),id);
  if(!result.meta.changes)fail(409,'Choices already recorded; check current job');
  const current=await first(env,'SELECT * FROM recipe_intake WHERE id=?',id);
  if(current.requester_session){const notify=notifyIntakeSubmitter(env,current,'Choose which recipes to add from this link.','Choose recipes').catch(()=>{});if(ctx?.waitUntil)ctx.waitUntil(notify);else await notify}
  return json({submission:await richIntakeMaterial(env,current)})
 }
 if(action==='select'){
  requireAuth(auth,true);if(m!=='POST')fail(405,'Method not allowed');if(row.actor!==auth.actor)fail(403,'Only the submitter can choose recipes');if(!row.options_json)fail(409,'No recipe choices are ready');const d=await readJson(req,4096),known=JSON.parse(row.options_json);
  if(d.dismiss===true){if(row.selection_json||row.status!=='processing')fail(409,'Selection already handled');const ts=new Date().toISOString();await run(env,"UPDATE recipe_intake SET status='failed',detail='Selection dismissed',reviewed_at=?,updated_at=? WHERE id=? AND status='processing' AND selection_json IS NULL",ts,ts,id);return json({dismissed:true})}
  if(!Array.isArray(d.keys)||d.keys.length<1||d.keys.length>known.length||new Set(d.keys).size!==d.keys.length||d.keys.some(k=>!known.some(o=>o.key===k)))fail(400,'Choose one or more listed recipes');
  const selected=known.filter(o=>d.keys.includes(o.key)).map(o=>o.key),serialized=JSON.stringify(selected);
  if(row.selection_json){if(row.selection_json!==serialized)fail(409,'Selections already saved');return json({submission:await richIntakeMaterial(env,row),duplicate:true})}
  if(row.status!=='processing'||Date.parse(row.updated_at)<now()-DAY)fail(409,'Selection expired; submit the link again');
  if(!(await readIntakeConfig(env)))fail(503,'Recipe Bot connection is not configured');
  const existing=[];for(const k of selected){const prior=await sourceItem(env,row.source_url,k);if(prior?.deleted_at)fail(409,'A selected recipe is in the Archive. Restore the original card.');if(prior)existing.push({key:k,id:prior.id})}
  const changed=await run(env,"UPDATE recipe_intake SET selection_json=?,updated_at=? WHERE id=? AND status='processing' AND selection_json IS NULL",serialized,new Date().toISOString(),id);
  if(!changed.meta.changes){const current=await first(env,'SELECT * FROM recipe_intake WHERE id=?',id);if(current.selection_json===serialized)return json({submission:await richIntakeMaterial(env,current),duplicate:true});fail(409,'Selections already saved')}
  for(const o of existing)await associateMulti(env,row,o.key,o.id);
  let current=await finalizeMulti(env,id);
  if(current.status==='processing'){
   const dispatch=(async()=>{const sent=await sendIntakeWebhook(env,{version:1,kind:'recipe-intake-selection',submissionId:id,submittedAt:current.submitted_at});if(!sent.ok){await run(env,"UPDATE recipe_intake SET detail=? WHERE id=? AND status='processing'",'Selection delivery not confirmed; support will review.',id);await recordSaveFailure(env,{kind:'recipe-intake-failure',id:crypto.randomUUID(),timestamp:new Date().toISOString(),operation:'intake',origin:'household-app',status:502,reason:'Selection webhook not confirmed: '+sent.code,submissionId:id,errorType:'WebhookDelivery'},ctx,false)}})();
   if(ctx?.waitUntil)ctx.waitUntil(dispatch);else await dispatch
  }
  return json({submission:await richIntakeMaterial(env,current)},202)
 }
 if(!auth.bot)fail(403,'Recipe Bot access required');if(!row.selection_json)fail(409,'Submitter has not chosen recipes');
 if(action==='selection'){
  if(m!=='GET')fail(405,'Method not allowed');const current=await finalizeMulti(env,id),rich=await richIntakeMaterial(env,current);return json({sourceUrl:row.source_url,submissionId:id,status:rich.status,options:rich.options.filter(o=>o.selected),recipeIds:rich.recipeIds})
 }
 if(action==='selection-failure'){
  if(m!=='POST')fail(405,'Method not allowed');const d=await readJson(req,2048);if(!JSON.parse(row.selection_json).includes(d.key)||!['source-unavailable','missing-details','publish-failed','unsupported','archived'].includes(d.code))fail(400,'Invalid selected item failure');
  const prior=await first(env,'SELECT * FROM recipe_intake_results WHERE submission_id=? AND item_key=?',id,d.key);
  if(prior){if(prior.failure_code===d.code)return json({submission:await richIntakeMaterial(env,row)});fail(409,'Selected item already resolved')}
  if(row.status!=='processing')fail(409,'Selection is not active');
  await run(env,'INSERT OR IGNORE INTO recipe_intake_results (submission_id,item_key,failure_code) VALUES (?,?,?)',id,d.key,d.code);
  const current=await finalizeMulti(env,id);
  if(d.code==='publish-failed')await recordSaveFailure(env,{kind:'recipe-intake-failure',id:crypto.randomUUID(),timestamp:new Date().toISOString(),operation:'intake',origin:'bot-api',status:422,reason:'Selected recipe publishing failed',submissionId:id,errorType:'RecipeIntake'},ctx,true);
  else {const notify=notifyIntakeSubmitter(env,current,'One selected recipe could not be added. Open Recipe Book for details.').catch(()=>{});if(ctx?.waitUntil)ctx.waitUntil(notify);else await notify}
  return json({submission:await richIntakeMaterial(env,current)})
 }
 fail(405,'Method not allowed')
}
async function queueIntake(req,env,auth,ctx,m){
 requireAuth(auth,true);
 await run(env,"UPDATE recipe_intake SET status='failed',detail='Recipe selection expired. Submit the link again.',updated_at=? WHERE status='processing' AND options_json IS NOT NULL AND selection_json IS NULL AND updated_at<?",new Date().toISOString(),new Date(now()-DAY).toISOString());
 if(m==='GET'){await expireIntakePhotos(env,ctx);let rows=await all(env,"SELECT i.* FROM recipe_intake i LEFT JOIN recipes r ON r.id=i.recipe_id WHERE r.deleted_at IS NULL AND (i.status<>'failed' OR i.actor=?) AND (i.options_json IS NULL OR i.actor=?) ORDER BY i.submitted_at DESC LIMIT 30",auth.actor,auth.actor);return json({configured:!!(await readIntakeConfig(env)),submissions:await Promise.all(rows.map(row=>richIntakeMaterial(env,row)))})}
 if(m!=='POST')fail(405,'Method not allowed');
 const d=await readJson(req,8192),source=intakeSource(d.url),known=await first(env,"SELECT options_json FROM recipe_intake WHERE source_url=? AND options_json IS NOT NULL ORDER BY updated_at DESC LIMIT 1",source),existing=known?null:await findSourceRecipe(env,source);
 if(existing)return json({existing:true,recipeId:existing.id},200);
 await purgeExpiredTrash(env);if(await deletedSource(env,source))fail(409,'This recipe is in the Archive. Open Settings → Archive to restore it.');
 const duplicate=await first(env,"SELECT * FROM recipe_intake WHERE source_url=? AND status IN ('queued','dispatched','processing')",source);if(duplicate){if(duplicate.options_json&&duplicate.actor!==auth.actor)fail(409,'Someone in your household is already choosing recipes from this link');return json({submission:await richIntakeMaterial(env,duplicate),duplicate:true},200)}
 if(!(await readIntakeConfig(env)))fail(503,'Recipe Bot connection is not configured yet. Manual entry is still available.');
 await checkIntakeQuota(env,auth.actor);
 const id=crypto.randomUUID(),ts=new Date().toISOString();let inserted=await run(env,"INSERT OR IGNORE INTO recipe_intake (id,source_url,actor,status,submitted_at,updated_at,requester_session,options_json) SELECT ?,?,?,?,?,?,?,? WHERE "+intakeQuotaSQL,id,source,auth.actor,known?'processing':'queued',ts,ts,auth.hash,known?.options_json??null,...intakeQuotaArgs(auth.actor));
 if(!inserted.meta.changes){let prior=await first(env,"SELECT * FROM recipe_intake WHERE source_url=? AND status IN ('queued','dispatched','processing')",source);if(prior){if(prior.options_json&&prior.actor!==auth.actor)fail(409,'Someone in your household is already choosing recipes from this link');return json({submission:await richIntakeMaterial(env,prior),duplicate:true},200)}await checkIntakeQuota(env,auth.actor);fail(409,'Recipe request changed; reload')}
 let row=await first(env,'SELECT * FROM recipe_intake WHERE id=?',id);
 if(known)return json({submission:await richIntakeMaterial(env,row)},202);
 const promise=dispatchIntake(env,row,ctx).catch(()=>console.error('recipe-intake dispatch processing failed'));if(ctx?.waitUntil)ctx.waitUntil(promise);else await promise;
 return json({submission:intakeMaterial(row)},202)
}
async function intakeJob(req,env,auth,id,action,ctx){
 requireAuth(auth);if(!auth.bot)fail(403,'Recipe Bot access required');
 let row=await first(env,'SELECT * FROM recipe_intake WHERE id=?',id);if(!row)fail(404,'Recipe submission not found');
 if(action==='claim'){
 if(row.kind==='photo'&&Date.parse(row.submitted_at)<=now()-DAY){await expireIntakePhotos(env,ctx);fail(410,'Recipe photos expired; submit again')}
 const matched=row.kind==='photo'?null:await findSourceRecipe(env,row.source_url);
 if(matched&&['queued','dispatched'].includes(row.status)){await run(env,"UPDATE recipe_intake SET status='completed',recipe_id=?,updated_at=?,detail=NULL WHERE id=? AND status IN ('queued','dispatched')",matched.id,new Date().toISOString(),id)}
 let claimed=await run(env,"UPDATE recipe_intake SET status='processing',updated_at=?,detail=NULL WHERE id=? AND status IN ('queued','dispatched')",new Date().toISOString(),id);
 row=await first(env,'SELECT * FROM recipe_intake WHERE id=?',id);return json({claimed:!!claimed.meta.changes,submission:await richIntakeMaterial(env,row)})
 }
 if(row.options_json)fail(409,'Use selected item outcome endpoints for multiple recipes');
 let d=await readJson(req,4096);
 if(d.status==='completed'){
 if(!isUuid(d.recipeId))fail(400,'Valid recipe ID required');
 if(row.status==='completed'){if(row.recipe_id===d.recipeId)return json({submission:intakeMaterial(row)});fail(409,'Submission already completed')}
 if(row.status!=='processing')fail(409,'Submission has not been claimed');
 const recipe=await first(env,'SELECT id,document FROM recipes WHERE id=? AND deleted_at IS NULL',d.recipeId);if(!recipe||(row.kind==='url'&&intakeSource(JSON.parse(recipe.document).sourceUrl)!==row.source_url))fail(409,'Recipe source does not match submission');
 await run(env,"UPDATE recipe_intake SET status='completed',recipe_id=?,detail=NULL,updated_at=? WHERE id=? AND status='processing'",recipe.id,new Date().toISOString(),id);
 }else if(d.status==='failed'){
 if(row.status==='failed')return json({submission:intakeMaterial(row)});if(row.status!=='processing')fail(409,'Submission has not been claimed');
 const reasons={'archived':'This recipe is in the Archive. Open Settings → Archive to restore it.','source-unavailable':'This recipe link is private or unavailable. Try a public link, a photo, or manual entry.','missing-details':'Missing recipe details','publish-failed':'Recipe publishing failed','unsupported':'Recipe cannot be processed','unreadable-photo':'Recipe photo is unclear. Retake a well-lit, complete photo.','multiple-recipes':'Please submit one recipe at a time.'};
 let reason=Object.hasOwn(reasons,d.code)?reasons[d.code]:null;if(!reason)fail(400,'Invalid failure code');
 // No arbitrary external error details are persisted or displayed.
 const ts=new Date().toISOString();const upd=await run(env,"UPDATE recipe_intake SET status='failed',detail=?,updated_at=? WHERE id=? AND status='processing'",reason,ts,id);
 if(upd.meta.changes){
 const notice=notifyIntakeSubmitter(env,row,reason).catch(()=>console.error('Recipe submitter notification failed'));if(ctx?.waitUntil)ctx.waitUntil(notice);else await notice;
 // User-correctable input problems are private to the submitter, not support incidents.
 if(!['source-unavailable','missing-details','unreadable-photo','multiple-recipes','unsupported','archived'].includes(d.code))await recordSaveFailure(env,{kind:'recipe-intake-failure',id:crypto.randomUUID(),timestamp:ts,operation:'intake',origin:'bot-api',status:422,reason,submissionId:id,errorType:'RecipeIntake'},ctx,true)
 }
 }else fail(400,'Invalid submission outcome');
 row=await first(env,'SELECT * FROM recipe_intake WHERE id=?',id);if(row.kind==='photo'&&['completed','failed'].includes(row.status))await cleanupIntakePhotos(env,id).catch(()=>console.error('Recipe scan cleanup will retry'));return json({submission:intakeMaterial(row)})
}
async function claimClientSupportReport(env,operation,failureType){
 const t=now(),upsert=" ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires_at>? THEN count+1 ELSE 1 END,expires_at=CASE WHEN expires_at>? THEN expires_at ELSE excluded.expires_at END WHERE expires_at<=? OR count<?";
 const group='client-support:'+operation+':'+failureType;
 const [category,total]=await env.DB.batch([
  stmt(env,'INSERT INTO attempts VALUES (?,?,?)'+upsert,group,1,t+5*60000,t,t,t,1),
  stmt(env,'INSERT INTO attempts SELECT ?,?,? WHERE changes()>0'+upsert,'client-support:all',1,t+15*60000,t,t,t,6)
 ]);
 return !!category.meta.changes&&!!total.meta.changes
}
async function alertSaveFailure(env,report){
 // User-correctable entry errors remain in the inbox; meaningful failures notify the configured service.
 if(report.origin==='household-app'&&report.status!==null&&report.status<500&&![409,412].includes(report.status)&&report.operation!=='intake')return;
 if(!(await readIntakeConfig(env)))return;
 // Server-confirmed failures keep every durable record; equivalent alerts
 // share a cooldown so repeated conflicts cannot repeatedly wake the bot.
 // Browser fallback reports have their own stricter admission limit above.
 if(!['connection','unexpected-response'].includes(report.errorType)){
  const t=now(),group='server-support-alert:'+report.origin+':'+report.operation+':'+String(report.status??'none')+':'+await digest(report.reason);
  const upsert=" ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires_at>? THEN count+1 ELSE 1 END,expires_at=CASE WHEN expires_at>? THEN expires_at ELSE excluded.expires_at END WHERE expires_at<=? OR count<?";
  const [category,total]=await env.DB.batch([
   stmt(env,'INSERT INTO attempts VALUES (?,?,?)'+upsert,group,1,t+5*60000,t,t,t,1),
   stmt(env,'INSERT INTO attempts SELECT ?,?,? WHERE changes()>0'+upsert,'server-support-alert:all',1,t+15*60000,t,t,t,12)
  ]);
  if(!category.meta.changes||!total.meta.changes)return
 }
 const result=await sendIntakeWebhook(env,{version:1,kind:'recipe-failure',failureId:report.id,timestamp:report.timestamp,operation:report.operation,origin:report.origin,status:report.status??null,reason:report.reason});
 if(!result.ok)console.error('recipe-support webhook delivery not confirmed: '+result.code)
}
async function recordSaveFailure(env,report,ctx,notify=true){
 const result=await run(env,'INSERT OR IGNORE INTO recipe_support_failures (id,occurred_at,correlation,report) VALUES (?,?,?,?)',report.id,report.timestamp,report.correlation??null,JSON.stringify(report));
 if(result.meta.changes){console.error(JSON.stringify(report));if(notify){const pending=alertSaveFailure(env,report).catch(()=>console.error('recipe-support webhook dispatch failed'));if(ctx?.waitUntil)ctx.waitUntil(pending);else await pending}}return result.meta.changes
}
async function supportInbox(req,env,m){
 const a=req.headers.get('Authorization')||'';if(!env.SUPPORT_MONITOR_KEY||!a.startsWith('Bearer ')||!await equal(a.slice(7),env.SUPPORT_MONITOR_KEY))fail(401,'Support monitor access required');
 // Scope is limited to sanitized support events, not household recipes.
 if(m==='GET'){const rows=await all(env,"SELECT id,report,state,handled_at FROM recipe_support_failures WHERE state='new' ORDER BY occurred_at LIMIT 100");return json({failures:rows.map(row=>({...JSON.parse(row.report),state:row.state,handledAt:row.handled_at})),hasMore:rows.length===100})}
 if(m==='POST'){const d=await readJson(req,4096),ids=d.ids;if(!Array.isArray(ids)||ids.length<1||ids.length>100||ids.some(id=>typeof id!=='string'||!(/^[a-f0-9-]{36}$/).test(id))||!['reviewed','attention','test'].includes(d.disposition))fail(400,'Invalid support disposition');
  let updated=0;for(let id of new Set(ids)){let r=await run(env,"UPDATE recipe_support_failures SET state=?,handled_at=? WHERE id=? AND state='new'",d.disposition,new Date().toISOString(),id);updated+=r.meta.changes}
  await run(env,"DELETE FROM recipe_support_failures WHERE state IN ('reviewed','recovered','test') AND occurred_at<?",new Date(now()-30*DAY).toISOString());return json({updated})}
 fail(405,'Method not allowed')
}
async function handle(req,env,ctx){
 const u=new URL(req.url),p=u.pathname,m=req.method;
 if(!p.startsWith('/api/')){
   if(p==='/robots.txt')return new Response('User-agent: *\nDisallow: /\n',{headers:{...SEC,'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-cache'}});
   if(p==='/settings/advanced'&&env.DB){const a=await authenticate(req,env);if(a&&a.role!=='owner')return new Response(null,{status:302,headers:{...SEC,Location:'/settings','Cache-Control':'no-store'}})}
   let name=p==='/'||p==='/add'||p==='/settings'||p==='/settings/archive'||p==='/settings/advanced'||/^\/recipe\/[a-f0-9-]+$/.test(p)?'index.html':p.slice(1);
   if(!Object.hasOwn(MIME,name))return new Response('Not found',{status:404,headers:SEC});
   return new Response((name.endsWith('.png')||name.endsWith('.ico'))?unb64(ASSETS[name]):ASSETS[name],{headers:{...SEC,'Content-Type':MIME[name],'Cache-Control':'no-cache, must-revalidate',...(name==='sw.js'?{'Service-Worker-Allowed':'/'}:{})}});
 }
 if(!env.DB||!env.BUCKET)fail(503,'Recipe storage unavailable');
 if(p==='/api/support/inbox'&&['GET','POST'].includes(m))return supportInbox(req,env,m);
 if(p==='/api/archive/maintenance')return archiveMaintenance(req,env);
 if(p==='/api/backup'){
  const a=req.headers.get('Authorization')||'';
  if(!env.BACKUP_API_KEY||!a.startsWith('Bearer ')||!await equal(a.slice(7),env.BACKUP_API_KEY))fail(401,'Backup export access required');
  if(m!=='GET')fail(405,'Method not allowed');
  return exportRecipes(env,'zip',true)
 }

 if(p==='/api/login'&&m==='POST')return login(req,env);
 const auth=await authenticate(req,env);
 if(p==='/api/session'&&m==='GET')return json({authenticated:!!auth&&!auth.bot,role:auth?.role??null,expiresAt:auth?.expiresAt??null,notificationsConfigured:!!env.VAPID_PUBLIC_KEY&&!!env.VAPID_PRIVATE_JWK&&!!env.VAPID_SUBJECT});
 if(p==='/api/logout'&&m==='POST')return logout(req,env,auth);
 requireAuth(auth);if(!auth.bot&&!['GET','HEAD'].includes(m))sameOrigin(req);
 if(p==='/api/support/save-failure'&&m==='POST'){requireAuth(auth,true);let d=await readJson(req,2048);const validId=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v);
  if(!validId(d.id)||!['create','edit'].includes(d.operation)||!['connection','unexpected-response'].includes(d.failureType))fail(400,'Invalid support report');
  // Retry IDs and equivalent browser-reported failures share one notification
  // across the household. Keep the first detailed report; do not let a client
  // fill the inbox or repeatedly wake the Recipe Bot with fabricated failures.
  if(await first(env,'SELECT id FROM recipe_support_failures WHERE id=?',d.id))return json({received:true,coalesced:true});
  if(!await claimClientSupportReport(env,d.operation,d.failureType))return json({received:true,coalesced:true});
  await recordSaveFailure(env,{kind:'recipe-save-failure',id:d.id,timestamp:new Date().toISOString(),operation:d.operation,origin:'household-app',status:Number.isInteger(d.status)&&d.status>=400&&d.status<=599?d.status:null,reason:d.failureType==='connection'?'Connection failed during save; outcome unconfirmed':'Unexpected response during save; outcome unconfirmed',recipeId:validId(d.recipeId)?d.recipeId:null,expectedRevision:Number.isInteger(d.revision)&&d.revision>0?d.revision:null,errorType:d.failureType},ctx);
  return json({received:true})}

 if(p==='/api/tags'&&m==='GET')return json({tags:(await tagCatalog(env)).map(x=>x.tag)});
 if(p==='/api/admin/tags'&&['GET','POST'].includes(m))return adminTags(req,env,auth,m);
 if(p==='/api/intake/config'&&['GET','POST','DELETE'].includes(m))return intakeConfig(req,env,auth,m);
 if(p==='/api/intake/test-support'&&m==='POST'){requireAuth(auth,true);if(auth.role!=='owner')fail(403,'Only the household owner can test support routing');
 const id=crypto.randomUUID(),ts=new Date().toISOString(),report={kind:'recipe-save-failure',id,timestamp:ts,operation:'intake',origin:'household-app',status:null,reason:'Support channel test (no recipe mutation)',errorType:'SupportTest'};
 if(!(await readIntakeConfig(env)))fail(503,'Connect the Recipe Bot first');
 await recordSaveFailure(env,report,ctx,false);
 const sent=await sendIntakeWebhook(env,{version:1,kind:'recipe-failure',failureId:id,timestamp:ts,operation:'intake',origin:'household-app',status:null,reason:report.reason});
 if(!sent.ok)await run(env,"UPDATE recipe_support_failures SET state='test',handled_at=? WHERE id=?",new Date().toISOString(),id);
 return json({accepted:sent.ok,reference:id,result:sent.code},sent.ok?200:502)}

 if(p==='/api/intake'&&['GET','POST'].includes(m))return queueIntake(req,env,auth,ctx,m);
 if(p==='/api/intake/photo'&&m==='POST')return queuePhotoIntake(req,env,auth,ctx);
 const scan=p.match(/^\/api\/intake\/([a-f0-9-]{36})\/photos(?:\/([1-5]))?$/);if(scan&&m==='GET'&&isUuid(scan[1]))return intakePhotoSource(req,env,auth,scan[1],scan[2]?Number(scan[2]):null);
 const dismiss=p.match(/^\/api\/intake\/([a-f0-9-]{36})\/dismiss$/);if(dismiss&&m==='POST'&&isUuid(dismiss[1])){requireAuth(auth,true);const done=await run(env,"UPDATE recipe_intake SET reviewed_at=COALESCE(reviewed_at,?) WHERE id=? AND actor=? AND status='failed'",new Date().toISOString(),dismiss[1],auth.actor);if(!done.meta.changes)fail(404,'Failed recipe request not found');return json({dismissed:true})}
 const multi=p.match(/^\/api\/intake\/([a-f0-9-]{36})\/(options|select|selection|selection-failure)$/);if(multi&&isUuid(multi[1]))return handleMultiIntake(req,env,auth,m,multi[1],multi[2],ctx);
 const job=p.match(/^\/api\/intake\/([a-f0-9-]{36})\/(claim|outcome)$/);if(job&&m==='POST'&&isUuid(job[1]))return intakeJob(req,env,auth,job[1],job[2],ctx);
 if(p==='/api/import'&&m==='POST')fail(410,'Direct fetching is disabled. Use the configured Recipe Bot or enter the recipe manually.');
 if(p==='/api/push/key'&&m==='GET'){requireAuth(auth,true);return json({publicKey:env.VAPID_PUBLIC_KEY||null})}
 if(p==='/api/push/subscription'&&['POST','DELETE'].includes(m))return subscription(req,env,auth);
 if(p==='/api/archive')return archiveRecords(req,env,auth,m);
 if(p==='/api/archive/clear')return archiveRecords(req,env,auth,m,null,'clear');
 const archived=p.match(/^\/api\/archive\/([a-f0-9-]{36})(?:\/(restore|photo))?$/);if(archived&&isUuid(archived[1]))return archiveRecords(req,env,auth,m,archived[1],archived[2]);
 if(p==='/api/admin/deleted')return archiveRecords(req,env,auth,m,null,null,true);
 const trash=p.match(/^\/api\/admin\/deleted\/([a-f0-9-]{36})(?:\/(restore|photo))?$/);if(trash&&isUuid(trash[1]))return archiveRecords(req,env,auth,m,trash[1],trash[2],true);
 if(p==='/api/recipes'&&m==='GET'){await purgeExpiredTrash(env);let rows=await all(env,recipeStats+' WHERE r.deleted_at IS NULL ORDER BY r.created_at DESC');return json({recipes:rows.map(row=>material(row,auth)),tags:(await tagCatalog(env)).map(x=>x.tag)})}
 if(p==='/api/recipes/bulk'&&m==='POST')return bulkRecipes(req,env,auth);
 if(p==='/api/recipes'&&m==='POST')return insertRecipe(req,env,auth,ctx);
 let meta=p.match(/^\/api\/recipes\/([a-f0-9-]{36})\/(favorite|rating|cooked)$/);
 if(meta){requireAuth(auth,true);sameOrigin(req);const id=meta[1],kind=meta[2];let row=await first(env,recipeStats+' WHERE r.id=? AND r.deleted_at IS NULL',id);if(!row)fail(404,'Recipe not found');
  if(kind==='favorite'&&m==='PUT'){let d=await readJson(req,1024);if(typeof d.favorite!=='boolean')fail(400,'Favorite must be true or false');await run(env,'UPDATE recipes SET favorite=?,disliked=CASE WHEN ?=1 THEN 0 ELSE disliked END WHERE id=? AND deleted_at IS NULL',d.favorite?1:0,d.favorite?1:0,id)}
  else if(kind==='rating'&&m==='PUT'){const d=await readJson(req,1024);if(!['favorite','disliked','none'].includes(d.rating))fail(400,'Invalid recipe rating');await run(env,'UPDATE recipes SET favorite=?,disliked=? WHERE id=? AND deleted_at IS NULL',d.rating==='favorite'?1:0,d.rating==='disliked'?1:0,id)}
  else if(kind==='cooked'&&m==='POST'){let key=req.headers.get('Idempotency-Key');if(!key||!/^[a-zA-Z0-9._:-]{1,128}$/.test(key))fail(400,'A unique cook Idempotency-Key is required');let prior=await first(env,'SELECT recipe_id FROM cook_events WHERE event_id=?',key);if(prior&&prior.recipe_id!==id)fail(409,'Cook event belongs to another recipe');if(!prior){await run(env,'INSERT OR IGNORE INTO cook_events SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM recipes WHERE id=? AND deleted_at IS NULL)',key,id,new Date().toISOString(),id);prior=await first(env,'SELECT recipe_id FROM cook_events WHERE event_id=?',key);if(prior?.recipe_id!==id)fail(409,'Cook event belongs to another recipe')}}
  else fail(405,'Method not allowed');
  row=await first(env,recipeStats+' WHERE r.id=? AND r.deleted_at IS NULL',id);if(!row)fail(404,'Recipe not found');return json(material(row,auth),200,{'ETag':'"'+row.revision+'"'})
 }
 let match=p.match(/^\/api\/recipes\/([a-f0-9-]{36})$/);
 if(match){let id=match[1];if(m==='GET'){let row=await first(env,recipeStats+' WHERE r.id=? AND r.deleted_at IS NULL',id);if(!row)fail(404,'Recipe not found');return json(material(row,auth),200,{'ETag':'"'+row.revision+'"'})}
   if(m==='PUT')return updateRecipe(req,env,id,auth);
   if(m==='DELETE'){requireAuth(auth,true);let row=await first(env,recipeStats+' WHERE r.id=? AND r.deleted_at IS NULL',id);if(!row)fail(404,'Recipe not found');if(!canDelete(row,auth))fail(403,'Guests may only archive recipes they added on this device');if(req.headers.get('If-Match')!=='"'+row.revision+'"')fail(412,'Recipe has changed; reload');
    const ts=new Date().toISOString();const result=await run(env,'UPDATE recipes SET deleted_at=?,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND deleted_at IS NULL',ts,ts,id,row.revision);if(!result.meta.changes)fail(412,'Recipe has changed');return json({deleted:true,recoverable:true,expiresAt:new Date(Date.parse(ts)+TRASH_DAYS*DAY).toISOString()})}
 }
 let ph=p.match(/^\/api\/photos\/([a-f0-9-]{36})$/);if(ph&&m==='GET'){let row=await first(env,'SELECT photo_key,photo_type FROM recipes WHERE id=? AND deleted_at IS NULL',ph[1]);if(!row?.photo_key)fail(404,'Photo not found');let f=await env.BUCKET.get(row.photo_key);if(!f)fail(404,'Photo not found');return new Response(f.body,{headers:{...SEC,'Content-Type':row.photo_type,'Cache-Control':'private, no-store'}})}
 if(p==='/api/admin/restore'&&m==='POST')return restoreBackup(req,env,auth,u.searchParams.get('mode'));
 if(p==='/api/export'&&m==='GET'){requireAuth(auth,true);if(auth.role!=='owner')fail(403,'Only the household owner can export all recipes');return exportRecipes(env,u.searchParams.get('format')||'zip')}
 fail(404,'Endpoint not found')
}
export {normalize,encodePush,vapid,allowedPushEndpoint,zipStream,safeRecipeUrl,extractRecipeHtml,importedIngredient};
async function saveOperation(req){
 const p=new URL(req.url).pathname,m=req.method,match=p.match(/^\/api\/recipes\/([a-f0-9-]{36})$/);
 if(!(p==='/api/recipes'&&m==='POST')&&!(match&&m==='PUT'))return null;
 const rev=req.headers.get('If-Match')||'',expectedRevision=/^"\d{1,10}"$/.test(rev)?rev:null,key=req.headers.get('Idempotency-Key')||'';
 const correlation=m==='POST'&&/^[a-zA-Z0-9._:-]{1,128}$/.test(key)?await digest('create:'+key):match&&expectedRevision?await digest('edit:'+match[1]+':'+expectedRevision):null;
 return {operation:m==='POST'?'create':'edit',origin:req.headers.has('Authorization')?'bot-api':'household-app',recipeId:match?.[1]||null,expectedRevision,correlation};
}
function saveFailureContext(details,err){if(!details)return null;
 const status=err instanceof HttpError?err.status:500;
 const reason=err instanceof HttpError?String(err.message).slice(0,180):'Unexpected server error';
 // Report only app-defined messages and technical context; never raw bodies, URLs, headers, keys, images or stacks.
 return {kind:'recipe-save-failure',id:crypto.randomUUID(),timestamp:new Date().toISOString(),...details,status,reason,errorType:err instanceof HttpError?'HttpError':(['TypeError','Error','RangeError','SyntaxError'].includes(err?.name)?err.name:'UnknownError')};
}
export default {async fetch(req,env,ctx){let details=null;try{details=await saveOperation(req);const result=await handle(req,env,ctx);if(details&&result.ok&&details.correlation){try{await run(env,"UPDATE recipe_support_failures SET state='recovered',handled_at=? WHERE correlation=? AND state IN ('new','reviewed','attention')",new Date().toISOString(),details.correlation)}catch{console.error('recipe-support-inbox recovery update failed')}}return result}catch(e){const report=saveFailureContext(details,e);if(report&&![401,403].includes(report.status)&&!(report.status===409&&/\b(?:Archive|archived or cleared|permanently cleared)\b/.test(report.reason))){try{await recordSaveFailure(env,report,ctx)}catch{console.error(JSON.stringify(report));console.error('recipe-support-inbox persistence failed')}return json({error:report.reason,errorId:report.id},report.status)}if(e instanceof HttpError)return json({error:e.message},e.status);console.error('Recipe request failed',e?.name);return json({error:'Unexpected server error'},500)}}};
