import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { loadHybridModel, embedHybrid, modelVersion } from './hybrid-models.js';
import { extractHybrid } from './hybrid-extract.js';
import { fixtureHash, sections } from './hybrid-dataset.js';
import { hash } from './models.js';

const output = new URL('./results/', import.meta.url);
await mkdir(output, { recursive: true });
const keys = process.argv.slice(2);
if (!keys.length) keys.push('qwen', 'mini', 'bge', 'e5');
for (const key of keys) {
  if (!['qwen', 'mini', 'bge', 'e5'].includes(key)) throw new Error(`Unknown model ${key}`);
  const engine = await loadHybridModel(key);
  try {
    const file = new URL(`HYBRID_V2_${key}.json`, output);
    const before = process.memoryUsage().rss;
    const start = performance.now();
    if (key === 'qwen') {
      const cacheId = hash(JSON.stringify([fixtureHash, modelVersion(key), sections.map(({ id, topic, text }) => [id, topic, text])]));
      const checkpoint = new URL(`HYBRID_V2_qwen_${cacheId.slice(0, 16)}.jsonl`, output);
      const saved = await readFile(checkpoint, 'utf8').catch(error => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
      const results = new Map(saved.split('\n').filter(Boolean).map(line => {
        const item = JSON.parse(line);
        return [item.id, item];
      }));
      const remaining = sections.filter(item => !results.has(item.id));
      for (let i = 0; i < remaining.length; i += 8) {
        const batch = await extractHybrid(engine, remaining.slice(i, i + 8));
        batch.forEach(item => results.set(item.id, item));
        await appendFile(checkpoint, batch.map(item => JSON.stringify(item)).join('\n') + '\n');
        console.log(`Qwen ${results.size}/${sections.length}`);
      }
      const repeatedInput = sections.slice(-8);
      const repeatRuns = [];
      for (let i = 0; i < 3; i++) repeatRuns.push(await extractHybrid(engine, repeatedInput));
      await writeFile(file, JSON.stringify({ fixtureHash, version: modelVersion(key), results: [...results.values()], repeatRuns,
        loadMs: engine.loadMs, executionMs: performance.now() - start, newlyExtracted: remaining.length,
        totalPrimaryMs: [...results.values()].reduce((sum, item) => sum + item.msPerDescription, 0),
        rssBefore: before, rssAfter: process.memoryUsage().rss }));
    } else {
      const matching = sections.filter(item => !item.control);
      const vectors = await embedHybrid(engine, key, matching);
      await writeFile(file, JSON.stringify({ fixtureHash, version: modelVersion(key),
        results: Object.fromEntries(matching.map((item, i) => [item.id, vectors[i]])),
        loadMs: engine.loadMs, executionMs: performance.now() - start, rssBefore: before, rssAfter: process.memoryUsage().rss }));
      console.log(`${key}: ${vectors.length} vectors`);
    }
  } finally {
    await engine.close();
  }
}
