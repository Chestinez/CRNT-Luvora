import { readFile,readdir } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { vector } from '@electric-sql/pglite-pgvector';

export async function createV5TestApp() {
  const db=await PGlite.create({extensions:{pgcrypto,vector}});
  try {
    const local=new URL('../database/migrations/',import.meta.url);
    const base=process.env.LUVORA_TEST_MIGRATIONS ? new URL(process.env.LUVORA_TEST_MIGRATIONS) : local;
    const names=(await readdir(base)).filter(name=>name.endsWith('.sql')).sort();
    for(const name of names)await db.exec(await readFile(new URL(name,base),'utf8'));
    if(!names.includes('007_matching_v5_lab.sql'))await db.exec(await readFile(new URL('007_matching_v5_lab.sql',local),'utf8'));
    const query=async(sql,args)=>{
      const result=await db.query(sql,args);
      return {rows:result.rows,rowCount:result.rows.length || result.affectedRows || 0};
    };
    const key=Symbol.for('luvora.v5.test-db');
    globalThis[key]={query,pool:{connect:async()=>({query,release(){}})}};
    const hook=registerHooks({load(url,context,next){
      if(!url.endsWith('/src/db.js'))return next(url,context);
      return {format:'module',shortCircuit:true,source:"export const {query,pool}=globalThis[Symbol.for('luvora.v5.test-db')];"};
    }});
    process.env.NODE_ENV='test';
    process.env.LUVORA_MATCHING_V5_LAB='1';
    try {
      const {app}=await import('../src/app.js');
      return {app,query,close:()=>db.close()};
    } finally {hook.deregister();delete globalThis[key];}
  } catch(error) {await db.close();throw error;}
}

