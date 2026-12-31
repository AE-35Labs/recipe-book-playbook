// Cloud-only, expiry-only maintenance client. Never logs credential values or recipe data.
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline/promises';
const rl=createInterface({input:process.stdin,output:process.stdout,terminal:false});
const {url,service,mode='read'}=JSON.parse(await rl.question(''));rl.close();
const origin=new URL(url);
const trusted=new URL(process.env.RECIPE_SITE_ORIGIN||'invalid:');
if(origin.protocol!=='https:'||origin.username||origin.password||origin.port||origin.pathname!=='/'||origin.search||origin.hash||origin.href!==trusted.href||!origin.hostname.includes('.')||/^\d+\.\d+\.\d+\.\d+$/.test(origin.hostname)||/(^|\.)(localhost|local|internal|home|lan|test|invalid|example|onion)$/.test(origin.hostname))throw Error('Set RECIPE_SITE_ORIGIN to the exact verified HTTPS deployment origin');

if(!['read','purge'].includes(mode))throw Error('Invalid archive maintenance mode');
const key=readFileSync(process.env.RECIPE_ARCHIVE_KEY_FILE,'utf8').trim();
if(!/^[a-f0-9]{64}$/.test(key))throw Error('Archive maintenance secret unavailable');
const headers={Authorization:'Bearer '+key,...(service&&origin.hostname.endsWith('.chatgpt.site')?{'OAI-Sites-Authorization':'Bearer '+service}:{})};
const r=await fetch(origin.origin+'/api/archive/maintenance',{method:mode==='purge'?'POST':'GET',headers,redirect:'error',signal:AbortSignal.timeout(30000)});
if(!r.ok){console.log(JSON.stringify({status:r.status,ok:false}));process.exitCode=1}else{
 const data=await r.json();const fields=mode==='purge'?['purged','photos','expiredRemaining','pendingPhotos']:['expired','pendingPhotos'];
 console.log(JSON.stringify({status:r.status,ok:fields.every(k=>Number.isSafeInteger(data[k])&&data[k]>=0),...Object.fromEntries(fields.map(k=>[k,data[k]]))}));
}
