import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { loadHybridModel } from './hybrid-models.js';
import { extractHybrid } from './hybrid-extract.js';
import { v3Fixtures } from './v3-extraction-fixtures.js';
import { evidenceCandidates, ruleSuggestions, collapseSuggestions } from '../src/profile-understanding.js';
import { stagedSuggestions, stagedVersion, alternative, loadProfileAlternative } from '../src/profile-model.js';

const fact = row => [row.featureKey, row.role, row.value, Boolean(row.isExplicitHardRequirement)].join('/');
export function measure(rows) {
  let tp = 0, predicted = 0, expected = 0, neg = 0, negCorrect = 0, hardFp = 0, abstained = 0, unknown = 0, roleRight = 0, roleTotal = 0, unsupported = 0;
  for (const row of rows) {
    const truth = new Set(row.reference.map(fact));
    tp += row.suggestions.filter(item => truth.has(fact(item))).length;
    predicted += row.suggestions.length;
    expected += truth.size;
    if (!truth.size) { unknown++; if (!row.suggestions.length) abstained++; }
    for (const ref of row.reference) {
      if (ref.value === 'no') {
        neg++;
        if (row.suggestions.some(item => item.featureKey === ref.featureKey && item.role === ref.role && item.value === 'no')) negCorrect++;
      }
    }
    for (const item of row.suggestions) {
      const supported = row.reference.filter(ref => ref.featureKey === item.featureKey);
      if (!supported.length) unsupported++;
      else { roleTotal++; if (supported.some(ref => ref.role === item.role)) roleRight++; }
      if (item.isExplicitHardRequirement && !row.reference.some(ref => ref.isExplicitHardRequirement && fact(ref) === fact(item))) hardFp++;
    }
  }
  const latency = rows.map(row => row.ms).sort((a, b) => a - b);
  return { tp, predicted, expected, precision: predicted ? tp / predicted : null, recall: expected ? tp / expected : null,
    f1: predicted + expected ? 2 * tp / (predicted + expected) : null, neg, negCorrect, hardFp, abstained, unknown, roleRight, roleTotal, unsupported,
    valid: rows.filter(row => row.valid).length, total: rows.length, medianMs: latency[Math.floor(latency.length / 2)] };
}

const other = process.argv.includes('--smol');
const run = { model: other ? alternative : stagedVersion, rows: [], metrics: {}, runtime: { node: process.version } };
const engine = await (other ? loadProfileAlternative() : loadHybridModel('qwen'));
run.runtime.loadMs = engine.loadMs;
try {
  const tasks = other ? [['contrast', v3Fixtures.filter(item => item.split === 'dev')]] : [
    ['legacy', v3Fixtures],
    ['staged', v3Fixtures.filter(item => item.split === 'dev')],
    ['contrast', v3Fixtures.filter(item => item.split === 'dev')],
    ['rules', v3Fixtures],
  ];
  for (const [method, fixtures] of tasks) {
    for (const item of fixtures) {
      const start = performance.now();
      let suggestions, decisions, valid = true;
      if (method === 'legacy') {
        const evidence = evidenceCandidates(item.text, 'self');
        const output = await extractHybrid(engine, evidence.map((entry, i) => ({ id: String(i), topic: entry.topic,
          category: entry.category, text: entry.evidence })));
        suggestions = collapseSuggestions(output.map((result, i) => result.suggestion && ({
          ...result.suggestion, featureKey: evidence[i].key, isExplicitHardRequirement: result.suggestion.hard,
        })));
        decisions = output.map(result => result.raw);
        valid = output.every(result => result.valid);
      } else if (method === 'rules') {
        suggestions = ruleSuggestions(item.text, 'self');
      } else ({ suggestions, decisions } = await stagedSuggestions(item.text, 'self', engine, method));
      run.rows.push({ ...item, method, suggestions, decisions, valid, ms: performance.now() - start });
    }
    console.log(`${method} · ${fixtures.length} descriptions`);
  }
  const dev = method => measure(run.rows.filter(row => row.method === method && row.split === 'dev')).f1;
  run.selected = other || dev('contrast') > dev('staged') ? 'contrast' : 'staged';
  for (const item of v3Fixtures.filter(item => item.split !== 'dev')) {
    const start = performance.now();
    const output = await stagedSuggestions(item.text, 'self', engine, run.selected);
    run.rows.push({ ...item, method: run.selected, ...output, valid: true, ms: performance.now() - start });
  }
  const controls = [v3Fixtures[0], v3Fixtures.find(item => item.id === 'test-1')];
  run.repeat = [];
  for (let i = 0; i < 3; i++) {
    run.repeat.push(await Promise.all(controls.map(async item => (await stagedSuggestions(item.text, 'self', engine, run.selected)).decisions)));
  }
} finally {
  run.runtime.rssBytes = process.memoryUsage().rss;
  await engine.close();
}
for (const method of ['legacy', 'staged', 'contrast', 'rules']) {
  run.metrics[method] = Object.fromEntries(['dev', 'validation', 'test'].flatMap(split => {
    const rows = run.rows.filter(row => row.method === method && row.split === split);
    return rows.length ? [[split, measure(rows)]] : [];
  }));
}
await writeFile(new URL(other ? './results/V3_EXTRACTION_SMOL.json' : './results/V3_EXTRACTION.json', import.meta.url), JSON.stringify(run, null, 2));
console.log(JSON.stringify(run.metrics));
