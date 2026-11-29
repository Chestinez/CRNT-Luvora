import { readFile, writeFile } from 'node:fs/promises';
import { topics } from '../src/profile-understanding.js';

const output = new URL('./results/', import.meta.url);
const read = name => readFile(new URL(name, output), 'utf8').then(JSON.parse)
  .catch(error => { if (error.code === 'ENOENT') return null; throw error; });
const save = (name, lines) => writeFile(new URL(name, output), lines.join('\n') + '\n');
const f = (value, digits = 3) => Number.isFinite(value) ? value.toFixed(digits) : '—';
const quantile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
const [qwen, smol, matching, fast, real, fastHttp, realHttp, beforeWorker] = await Promise.all(
  ['V3_EXTRACTION.json','V3_EXTRACTION_SMOL.json','V3_HYBRID.json','v3-fast.json','v3-real.json','V3_HTTP_fast.json',
    'V3_HTTP_real.json','V3_HTTP_real_before_worker.json'].map(read));
if (!qwen || !matching) throw new Error('Run the extraction and matching experiments first.');

const models = [
  ['Qwen legacy', qwen.metrics.legacy.test],
  ['Qwen staged contrast', qwen.metrics[qwen.selected].test],
  ...(smol ? [['SmolLM2 staged contrast', smol.metrics.contrast.test]] : []),
  ['Explicit phrase rules', qwen.metrics.rules.test],
];
const extraction = ['# V3 extraction report', '',
  'The earlier Round 3 result was F1 0.191 and 0/24 negations on a different fixture bank. This comparison reruns the legacy prompt on the new bank so the improvement can also be measured on common inputs.',
  '', '## Pipeline diagnosis', '',
  'The legacy Transformers.js text generation pipeline applies the Qwen tokenizer chat template, includes the assistant generation prompt, left pads batches and suppresses duplicate special tokens. Its JavaScript pipeline trims decoded prompt characters. The legacy setup was greedy with two generated tokens and parsed digits 0–8. The Round 3 raw-output audit found code 3 in 170/188 records, and the same outputs in the single/batched check. The collapse was already in the decoded model response.',
  '', 'V3 explicitly formats messages with the model chat template and slices the generated token sequence directly. The staged run uses greedy one-token decisions restricted to valid option token IDs. It identifies supported topics and evidence spans with deterministic rules, asks separately for subject and stance, and records literal strength and conditions with rules. We compared two stance prompts on six development inputs, selected contrast by exact F1, and evaluated it on the disjoint validation and test inputs. The alternative uses the same frozen contrast prompt. Prompt changes, option constraints and token decoding changed together. The data do not isolate their individual effects or the effect of quantization.',
  '', 'Official prompt formatting is documented in the [Qwen model card](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct). The tested SmolLM2 weights are Apache-2.0 and use the published q4 ONNX artifact. [SmolLM2 model card](https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct)',
  '', '## Held-out extraction', '',
  'Fourteen author-labelled descriptions contain 12 expected facts. The evaluation tests explicit supported topics, with unseen wording in the held-out split. Whole-statement abstention is permitted. Rules and challenge cases were authored together, so rule performance estimates behavior on this vocabulary and does not establish general language understanding.',
  '', '| Method | Precision | Recall | F1 | Negation | Role* | Unsupported | Hard false positives | Abstained on unknown | Valid | Median ms |',
  '|---|---:|---:|---:|---|---|---|---:|---|---|---:|',
  ...models.map(([name, m]) => `| ${name} | ${f(m.precision)} | ${f(m.recall)} | ${f(m.f1)} | ${m.negCorrect}/${m.neg} | ${m.roleRight}/${m.roleTotal} | ${m.unsupported}/${m.predicted} | ${m.hardFp} | ${m.abstained}/${m.unknown} | ${m.valid}/${m.total} | ${f(m.medianMs, 1)} |`),
  '', '*Role counts only proposals with a referenced feature key. Exact matching also checks value and hard flag. A valid decision token does not guarantee a supported fact.',
  '', '| Qwen prompt | Development F1 | Validation F1 | Held-out F1 |', '|---|---:|---:|---:|',
  ...['legacy','staged','contrast'].map(key => `| ${key} | ${f(qwen.metrics[key].dev?.f1)} | ${f(qwen.metrics[key].validation?.f1)} | ${f(qwen.metrics[key].test?.f1)} |`),
  '', '## Category and failure review', '',
  '| Topic category | Expected held-out facts | Staged Qwen exact | Rules exact |', '|---|---:|---:|---:|'];
const exact = (a, b) => a.featureKey === b.featureKey && a.role === b.role && a.value === b.value &&
  Boolean(a.isExplicitHardRequirement) === Boolean(b.isExplicitHardRequirement);
const qRows = qwen.rows.filter(row => row.method === qwen.selected && row.split === 'test');
const rules = new Map(qwen.rows.filter(row => row.method === 'rules' && row.split === 'test').map(row => [row.id, row]));
for (const category of new Set(qRows.flatMap(row => row.reference.map(fact => topics[fact.featureKey].category)))) {
  const facts = qRows.flatMap(row => row.reference.filter(fact => topics[fact.featureKey].category === category).map(fact => ({ row, fact })));
  extraction.push(`| ${category} | ${facts.length} | ${facts.filter(({ row, fact }) => row.suggestions.some(item => exact(item, fact))).length} | ${facts.filter(({ row, fact }) => rules.get(row.id).suggestions.some(item => exact(item, fact))).length} |`);
}
for (const row of qRows.filter(item => item.reference.some(ref => !item.suggestions.some(suggestion => exact(suggestion, ref))) ||
  item.suggestions.some(suggestion => !item.reference.some(ref => exact(suggestion, ref))))) {
  extraction.push(`- ${row.id} — “${row.text}” → ${row.suggestions.map(item => [item.featureKey,item.role,item.value].join('/')).join(', ') || 'abstained'}. Expected ${row.reference.map(item => [item.featureKey,item.role,item.value].join('/')).join(', ') || 'no supported fact'}.`);
}
const repeat = run => run.repeat.filter(row => JSON.stringify(row) === JSON.stringify(run.repeat[0])).length;
extraction.push('', `Two fixed control inputs were generated three times. Qwen runs matched ${repeat(qwen)}/3${smol ? `, SmolLM2 ${repeat(smol)}/3` : ''}.`,
  '', 'Use direct structured entry and narrowly scoped phrase checks by default. Keep Qwen opt-in and require review. SmolLM2 did not improve accuracy. Evaluate more out-of-vocabulary and mixed-role cases with independent reviewers before changing this policy.');

const hybrid = ['# V3 matching report', '',
  'Eight authored topic contrasts each compare a mutual fit, forward conflict and reverse conflict. Each of five fixed seeds varies nuisance questionnaire traits with the same controlled textual labels. Forward and reciprocal judgments are distinct. B and C are included as secondary research comparisons. D simulates a reviewer correcting supported phrase suggestions. Real persistence and correction are covered by the browser suite.',
  '', '| Method | Mutual nDCG | Forward pair wins / 80 | Coverage | Per-seed nDCG |', '|---|---:|---:|---:|---|'];
for (const [key, result] of Object.entries(matching.metrics)) {
  hybrid.push(`| ${key} | ${f(result.ndcg)} | ${result.forwardWins}/80 | ${f(result.coverage)} | ${result.perSeed.map(value => f(value)).join(', ')} |`);
}
hybrid.push('', `${matching.repeats.filter(Boolean).length}/${matching.repeats.length} frozen-input score and rank checks matched exactly.`,
  '', `Reviewed phrase evidence was available for ${Object.values(matching.reviewed).filter(items => items.length).length}/${matching.samples.length} source statements. The reference control supplies every authored fact. Raw Qwen proposed evidence for ${Object.values(matching.raw).filter(items => items.length).length}/${matching.samples.length}. These counts describe extraction coverage before matching.`,
  '', 'D preserves the original scorer when neither direction has new evidence. Confirmed comparisons share category budgets. E2 and E3 suppress text similarity when either participant has a confirmed feature in that category for the relevant direction. This avoids scoring duplicate evidence and explains the equal D/E rankings on this dataset.',
  '', 'C2 did well on these direct contradictions. Its earlier Round 3 and Round 2 scores varied across broader cases, and pair inference is substantially slower than precomputed features. The present fixture set is too narrow to promote it to the default.',
  '', '## Selected ranking failures');
for (const method of ['A','D-raw','D','D-reference','E2','E3','C2']) {
  const failures = matching.metrics[method].failures;
  hybrid.push(`- ${method} — ${failures.length}/40 did not put the mutual fit strictly first. ${failures.slice(0, 4).map(item => `${item.topic} (seed ${item.seed}, first ${item.first})`).join('; ')}`);
}
hybrid.push('', 'Keep the explicit structured path. The next matching benchmark needs multi-topic trade-offs, independently reviewed pair labels, and sparse cases where embedding fallback can actually contribute.');

const e2e = ['# V3 Playwright and backend verification', '',
  'The test harness applies the real SQL migrations to disposable PostgreSQL WASM with pgvector, then serves the existing Express app over HTTP using the pg client. The deterministic provider is injected only in test mode. The real suite calls local Qwen and stores real BGE/E5 vectors.',
  '', '| Suite | Passed | Failed | Skipped | Duration s |', '|---|---:|---:|---:|---:|'];
for (const [label, run] of [['Deterministic Chromium',fast],['Real local AI Chromium',real]]) {
  e2e.push(run ? `| ${label} | ${run.stats.expected} | ${run.stats.unexpected} | ${run.stats.skipped} | ${f(run.stats.duration / 1000, 1)} |` :
    `| ${label} | pending report | — | — | — |`);
}
e2e.push('', 'Desktop Chromium plus a 375 × 812 mobile viewport and keyboard entry. Retries are disabled. Screenshot, trace and video are retained on failure. The first fast run timed out locating the manual Topic control. Explicit accessible names fixed it. [First failure screenshot](V3_FIRST_FAILURE.png) · [Trace](V3_FIRST_FAILURE_TRACE.zip)',
  '', 'The configured developer PostgreSQL connection refused TCP connections on port 5433. That database was not migrated. The isolated SQL checks exercise revision conflicts, access scoping, explicit preference precedence, model-version isolation and preservation of V2 records by migration 004.',
  '', '[Deterministic JSON](v3-fast.json) · [Real-model JSON](v3-real.json) · [Deterministic HTML report](../../playwright-report/v3-fast/index.html) · [Real-model HTML report](../../playwright-report/v3-real/index.html)');

const review = ['# V3 scripted review burden', '',
  'Acceptance, correction, rejection, misunderstood, direct entry and removal were exercised as separate scripted journeys. A correction remains saved after reload and changes the relevant forward score. Explicit manual input blocks later suggestion acceptance for the same topic and role. Editing or deleting the source removes its pending suggestions and vectors, while a confirmed decision remains active with a review notice.',
  '', 'The instrumented positive journey used one review click for one acceptance. The deliberately wrong-negation journey used three interactions to open Edit, choose the corrected value and save. These are scripted interaction counts.',
  '', '## HTTP-observed review outcomes'];
for (const [label, data] of [['Deterministic', fastHttp],['Real model', realHttp]]) {
  if (!data) continue;
  const decisions = data.filter(row => row.action && row.status === 200);
  const counts = Object.fromEntries(['accepted','corrected','rejected','misunderstood'].map(action =>
    [action, decisions.filter(row => row.action === action).length]));
  const rates = Object.entries(counts).map(([key, count]) => `${key} ${count} (${f(decisions.length ? 100 * count / decisions.length : null, 1)}%)`);
  review.push(`- ${label} — ${decisions.length} successful decisions. ${rates.join(', ')}. Direct-entry writes ${data.filter(row => row.path.endsWith('/preferences') && row.method === 'PUT' && row.status === 200).length}.`);
}
review.push('', 'These suites deliberately exercise failure paths and do not estimate the acceptance rate or abandonment of actual people. User decision timing, satisfaction and completion require a consented usability study.');

const performance = ['# V3 measured performance', '',
  '| Model | Load ms | Held-out median ms/description | RSS MiB after run |', '|---|---:|---:|---:|',
  `| Qwen staged | ${f(qwen.runtime.loadMs, 1)} | ${f(qwen.metrics[qwen.selected].test.medianMs, 1)} | ${f(qwen.runtime.rssBytes / 1048576, 1)} |`,
  ...(smol ? [`| SmolLM2 staged | ${f(smol.runtime.loadMs, 1)} | ${f(smol.metrics.contrast.test.medianMs, 1)} | ${f(smol.runtime.rssBytes / 1048576, 1)} |`] : []),
  '', '## Offline vectors and online scoring', '',
  `For 32 descriptions, MiniLM took ${f(matching.preprocessing.mini, 1)} ms, BGE ${f(matching.preprocessing.bge, 1)} ms and E5 ${f(matching.preprocessing.e5, 1)} ms after model load. A 384-dimensional float32 payload takes 1,536 bytes per vector before SQL storage overhead. Qwen and embedding inference occur outside discovery requests.`,
  '', '| Ranking method | Median in-process ms/query |', '|---|---:|',
  ...Object.keys(matching.metrics).map(method => `| ${method} | ${f(quantile(matching.rows.filter(row => row.method === method).map(row => row.ms), .5), 4)} |`),
  '', '## Application HTTP and SQL', '',
  '| Suite | Request | Samples | Median ms | p95 ms |', '|---|---|---:|---:|---:|'];
for (const [label, data] of [['Fast',fastHttp],['Real',realHttp]]) {
  if (!data) continue;
  const groups = Object.groupBy(data.filter(row => row.status < 400), row => row.method + ' ' + row.path);
  for (const [path, rows] of Object.entries(groups)) {
    const times = rows.map(row => row.ms);
    performance.push(`| ${label} | ${path} | ${rows.length} | ${f(quantile(times,.5),1)} | ${f(quantile(times,.95),1)} |`);
  }
}
if (beforeWorker && realHttp) {
  const worstPoll = data => Math.max(...data.filter(row => row.path.includes('/jobs/')).map(row => row.ms));
  performance.push('', `The slowest observed real-model status poll was ${f(worstPoll(beforeWorker), 1)} ms before worker isolation and ${f(worstPoll(realHttp), 1)} ms in the current run. The real browser test requires an unrelated description write to complete in under five seconds during analysis. These are before/after spot checks, with different warmup and machine load.`);
}
performance.push('', 'HTTP durations are server-side elapsed time through real local requests and isolated SQL, including transaction work where applicable. Analysis acknowledgement excludes background inference. Initial model loading can include downloading a model artifact. The scripted real-model browser test includes browser interactions, SQL, polling and inference. These are small workloads and do not measure networked production throughput.');

await Promise.all([
  save('V3_EXTRACTION_REPORT.md', extraction), save('V3_HYBRID_REPORT.md', hybrid), save('V3_E2E_REPORT.md', e2e),
  save('V3_USER_REVIEW_REPORT.md', review), save('V3_PERFORMANCE.md', performance),
]);
