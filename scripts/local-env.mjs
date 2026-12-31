import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
export function localEnv(dbPath=':memory:'){
 const db=new DatabaseSync(dbPath);db.exec('PRAGMA foreign_keys=ON');db.exec(readFileSync(new URL('../drizzle/0000_initial.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0001_recipe_ownership.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0002_favorites_and_cooks.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0003_support_inbox.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0004_recipe_intake.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0005_tag_catalog.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0006_intake_reviewed.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0007_recently_deleted.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0008_photo_intake.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0009_recipe_dislike.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0010_exclusive_rating.sql',import.meta.url),'utf8'));db.exec(readFileSync(new URL('../drizzle/0011_multi_recipe_intake.sql',import.meta.url),'utf8'));
 class Statement{
  constructor(sql,args=[]){this.sql=sql;this.args=args}
  bind(...args){return new Statement(this.sql,args)}
  async first(){return db.prepare(this.sql).get(...this.args)||null}
  async all(){return {results:db.prepare(this.sql).all(...this.args)}}
  async run(){const prepared=db.prepare(this.sql);if(/^\s*SELECT\b/i.test(this.sql))return {results:prepared.all(...this.args),meta:{changes:0}};const r=prepared.run(...this.args);return {meta:{changes:Number(r.changes)}}}
 }
 const objects=new Map();
 return {DB:{prepare:s=>new Statement(s),async batch(items){db.exec('BEGIN');try{let r=[];for(let i of items)r.push(await i.run());db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}},BUCKET:{async put(k,b,m){objects.set(k,{b:new Uint8Array(b),m})},async get(k){let o=objects.get(k);return o?{body:o.b,arrayBuffer:async()=>o.b.buffer.slice(o.b.byteOffset,o.b.byteOffset+o.b.byteLength)}:null},async delete(k){objects.delete(k)}},INTAKE_WEBHOOK_URL:'https://hooks.example.com/automations/webhook/test-intake',HOUSEHOLD_PIN:'654321',GUEST_PIN:'123456',BOT_API_KEY:'local-test-key-only',SUPPORT_MONITOR_KEY:'local-support-only',ARCHIVE_MAINTENANCE_KEY:'local-expiry-only',BACKUP_API_KEY:'local-backup-read-only',INTAKE_CONFIG_KEY:'00'.repeat(32),db,objects}
}
