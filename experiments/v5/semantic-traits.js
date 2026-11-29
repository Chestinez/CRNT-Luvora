import { writeFile, mkdir } from 'node:fs/promises';
import { catalogue, traitSuggestions } from './domain.js';
import { embedHybrid, loadHybridModel, modelVersion, models } from '../hybrid-models.js';
import { cosine } from '../../src/recommendations/semantic.js';

const cases = [
  ['quiet', []], ['soft-spoken', ['soft_spoken']], ['I speak in a gentle, low voice', ['soft_spoken']],
  ['I am introverted', ['introverted']], ['I recharge after spending time by myself', ['introverted']],
  ['enjoys quiet evenings', ['quiet_evenings']], ['A slow night at home is my favorite way to spend a weekend', ['quiet_evenings']],
  ['shy around strangers', ['shy_strangers']], ['I feel timid meeting unfamiliar people', ['shy_strangers']],
  ['calm under pressure', ['calm_under_pressure']], ['I stay composed in emergencies', ['calm_under_pressure']],
  ['socially active but soft-spoken', ['soft_spoken']], ['I enjoy hiking and pottery', ['outdoors','creative_hobbies']],
];
const keys = Object.keys(catalogue);
const entries = keys.map(key=>catalogue[key].join('. '));
const data = {cases: cases.map(([text,expected])=>({text,expected,lexical:traitSuggestions(text)})),models:{}};
for (const model of ['bge','e5']) {
  let engine;
  try {
    engine=await loadHybridModel(model);
    const vectors=await embedHybrid(engine,model,[...entries.map(text=>({text,role:'self'})),
      ...cases.map(([text])=>({text,role:'desired'}))]);
    const rows=cases.map(([text,expected],i)=>{
      const results=keys.map((tag,j)=>({tag,similarity:cosine(vectors[j],vectors[keys.length+i])}))
        .sort((a,b)=>b.similarity-a.similarity);
      const lexical=traitSuggestions(text);
      return {text,expected,top:results.slice(0,3),hybrid:lexical.length ? lexical : results.slice(0,1).map(row=>row.tag)};
    });
    const positive=rows.filter(row=>row.expected.length);
    data.models[model]={id:models[model].id,version:modelVersion(model),loadMs:engine.loadMs,
      top1:positive.filter(row=>row.expected.includes(row.top[0].tag)).length,
      hybridAny:positive.filter(row=>row.hybrid.some(tag=>row.expected.includes(tag))).length,
      ambiguousSuggestions:rows.filter(row=>!row.expected.length && row.hybrid.length).length,positive:positive.length,rows};
  } catch(error) { data.models[model]={status:'blocked',error:error.message}; }
  finally { await engine?.close(); }
}
await mkdir(new URL('./results/',import.meta.url),{recursive:true});
await writeFile(new URL('./results/traits.json',import.meta.url),JSON.stringify(data,null,2)+'\n');
console.log(JSON.stringify(data.models,null,2));

