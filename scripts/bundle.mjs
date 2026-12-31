import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const names=['index.html','style.css','app.js','sw.js','manifest.webmanifest','icon.svg'];
const assets=Object.fromEntries(await Promise.all(names.map(async n=>[n,await readFile('web/'+n,'utf8')])));
for(const n of ['apple-touch-icon.png','icon-192.png','icon-512.png','favicon.ico']) assets[n]=Buffer.from(await readFile('web/'+n)).toString('base64');
const version=createHash('sha256').update(JSON.stringify(assets)).digest('hex').slice(0,12);
const paths=['style.css','app.js','manifest.webmanifest','icon.svg','apple-touch-icon.png','icon-192.png','icon-512.png','favicon.ico'];
for(const name of paths){
 assets['index.html']=assets['index.html'].replaceAll('"/'+name+'"','"/'+name+'?v='+version+'"');
 assets['sw.js']=assets['sw.js'].replaceAll("'/"+name+"'","'/"+name+'?v='+version+"'");
}
assets['index.html']=assets['index.html'].replace('</head>','<meta name="recipe-app-build" content="'+version+'"></head>');
const manifest=JSON.parse(assets['manifest.webmanifest']);
for(const icon of manifest.icons||[]) icon.src+='?v='+version;
assets['manifest.webmanifest']=JSON.stringify(manifest);
assets['sw.js']=assets['sw.js'].replace("recipe-shell-__BUILD__","recipe-shell-"+version);
let s=await readFile('worker/index.js','utf8');
await writeFile('dist/server/index.js','const ASSETS = '+JSON.stringify(assets)+';\n'+s);
console.log('Cookbook asset revision '+version);
