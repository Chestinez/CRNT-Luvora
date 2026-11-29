const mean = values => {
  const known = values.filter(value => value != null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
};
const ratio = (a, b) => b ? a / b : null;
const fmt = (value, digits = 3) => value == null ? '—' : value.toFixed(digits);
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];

function extractionMetrics(rows) {
  const predicted = rows.filter(row => row.suggestion);
  const labelled = rows.filter(row => row.section.reference);
  const comparable = predicted.filter(row => row.section.reference);
  const exact = comparable.filter(({ suggestion, section: { reference } }) =>
    ['role', 'value', 'hard'].every(key => suggestion[key] === reference[key])).length;
  const negated = labelled.filter(row => row.section.reference.value === 'no');
  const hard = labelled.filter(row => row.section.reference.hard);
  const unknown = rows.filter(row => !row.section.reference);
  const hardPredicted = predicted.filter(row => row.suggestion.hard);
  return { total: rows.length, predicted: predicted.length, labelled: labelled.length, exact,
    precision: ratio(exact, predicted.length), recall: ratio(exact, labelled.length), f1: ratio(2 * exact, predicted.length + labelled.length),
    schemaRate: ratio(rows.filter(row => row.valid).length, rows.length),
    unsupported: predicted.filter(row => !row.section.reference).length,
    unsupportedRate: ratio(predicted.filter(row => !row.section.reference).length, predicted.length),
    roleAccuracy: ratio(comparable.filter(row => row.suggestion.role === row.section.reference.role).length, comparable.length),
    negationAccuracy: ratio(negated.filter(row => row.suggestion?.value === 'no').length, negated.length),
    negationCount: negated.length, hardRecall: ratio(hard.filter(row => row.suggestion?.hard).length, hard.length),
    hardPrecision: ratio(hardPredicted.filter(row => row.section.reference?.hard).length, hardPredicted.length),
    abstention: ratio(unknown.filter(row => !row.suggestion).length, unknown.length), unknown: unknown.length,
    evidenceExact: ratio(predicted.filter(row => row.section.text.includes(row.suggestion.evidence)).length, predicted.length),
    medianMs: percentile(rows.map(row => row.msPerDescription), .5),
    accepted: rows.filter(row => row.review.status === 'accepted').length,
    corrected: rows.filter(row => row.review.status === 'corrected').length,
    rejected: rows.filter(row => row.review.status === 'rejected').length,
  };
}

function ranking(rows, score, label) {
  const ranked = rows.filter(item => label(item) != null)
    .sort((a, b) => (score(b) ?? -Infinity) - (score(a) ?? -Infinity));
  if (!ranked.some(item => score(item) != null)) return { ndcg: null, wins: 0, losses: 0, ties: 0 };
  const dcg = gains => gains.reduce((sum, gain, i) => sum + gain / Math.log2(i + 2), 0);
  const gains = ranked.map(item => 2 ** label(item) - 1);
  const ideal = dcg([...gains].sort((a, b) => b - a));
  const adjusted = [...gains];
  let wins = 0, losses = 0, ties = 0;
  for (let i = 0; i < ranked.length;) {
    let j = i + 1;
    while (j < ranked.length && Math.abs((score(ranked[j]) ?? -1) - (score(ranked[i]) ?? -1)) < 1e-12) j++;
    adjusted.fill(mean(gains.slice(i, j)), i, j);
    i = j;
  }
  for (const a of ranked) for (const b of ranked) {
    if (label(a) <= label(b)) continue;
    const delta = (score(a) ?? -1) - (score(b) ?? -1);
    if (Math.abs(delta) < 1e-12) ties++;
    else if (delta > 0) wins++;
    else losses++;
  }
  return { ndcg: ratio(dcg(adjusted), ideal), wins, losses, ties };
}
const mutual = rows => ranking(rows, row => row.reciprocal, row => row.mutualLabel);
const forward = rows => ranking(rows, row => row.forward.score, row => row.forwardLabel);

export function renderHybridReport(run) {
  const extraction = Object.fromEntries(['dev','validation','test','controls'].map(split => [split, extractionMetrics(run.extraction.filter(row =>
    split === 'controls' ? row.section.control : row.section.id.startsWith('v2-') &&
    Math.floor((Number(row.section.id.split(/[-:]/u)[1]) - 1) / 12) === ['dev','validation','test'].indexOf(split)))]));
  const matching = Object.fromEntries(run.methods.map(method => [method,
    Object.fromEntries(['dev','validation','test'].map(split => {
      const rows = run.records.filter(row => row.method === method && row.split === split);
      const values = run.seeds.map(seed => mean(rows.filter(row => row.seed === seed).map(row => mutual(row.rows).ndcg)));
      const average = mean(values);
      const known = values.filter(value => value != null);
      return [split, { ndcg: average, sd: known.length > 1 ? Math.sqrt(mean(known.map(value => (value - average) ** 2)) * known.length / (known.length - 1)) : null,
        seeds: values, forward: mean(rows.map(row => forward(row.rows).ndcg)),
        wins: rows.reduce((sum, row) => sum + mutual(row.rows).wins, 0), losses: rows.reduce((sum, row) => sum + mutual(row.rows).losses, 0),
        ties: rows.reduce((sum, row) => sum + mutual(row.rows).ties, 0),
        coverage: mean(rows.flatMap(row => row.rows.map(item => item.coverage))),
        scored: rows.flatMap(row => row.rows).filter(row => row.reciprocal != null).length,
        directionalDisagreements: rows.filter(row =>
          [...row.rows].sort((a, b) => (b.forward.score ?? -1) - (a.forward.score ?? -1) || a.id.localeCompare(b.id))[0].id !== row.rows[0].id).length }];
    }))]));
  const semantics = Object.fromEntries(['mini','bge','e5'].filter(key => run.semantic.some(row => row.model === key)).map(key => [key,
    Object.fromEntries(['dev','validation','test'].map(split => {
      const rows = run.semantic.filter(row => row.model === key && row.split === split);
      const forwardResults = rows.map(row => ranking(row.rows, item => item.cosine, item => item.label));
      const reverseResults = rows.map(row => ranking(row.rows, item => item.reverse, item => item.reverseLabel));
      return [split, { forward: mean(forwardResults.map(row => row.ndcg)), reverse: mean(reverseResults.map(row => row.ndcg)),
        comparisons: forwardResults.reduce((n, row) => n + row.wins + row.losses + row.ties, 0),
        wins: forwardResults.reduce((n, row) => n + row.wins, 0),
        contradictionsAhead: rows.filter(row => row.rows.find(item => item.id === 'opposed').cosine >= row.rows.find(item => item.id === 'mutual').cosine).length,
        categories: Object.fromEntries([...new Set(rows.map(row => row.category))].map(category => [category,
          mean(rows.filter(row => row.category === category).map(row => ranking(row.rows, item => item.cosine, item => item.label).ndcg))])) }];
    }))]));
  const lines = ['# Luvora Hybrid Matching V2', '',
    '## Research design', '',
    `Fixture SHA-256 \`${run.fixtureHash}\`. The fixture bank contains 36 authored queries, 108 graded candidate scenarios and eight extraction controls. Development, validation and held-out each contain 12 distinct topics. Labels were written into the challenge construction before inference and have no independent human review. Forward grades assess one text direction. Reciprocal grades are an independently specified controlled contrast between mutual agreement, forward opposition, and reverse opposition. Narrow controlled labels emphasize explicit conflict. They do not establish the right trade-off between all real preferences.`,
    '', 'All methods use the same eligibility filter. Each query has one deliberately age-ineligible decoy, excluded before scoring. Five seeds vary structured scores and reuse the authored text scenarios. The default category weights and 80/20 category blend were fixed before scoring. Missing traits and uncertain text remain eligible. Unknown forward labels are excluded from directional quality. Missing predictions sort last and can tie. There are at most three candidates, so nDCG@5 and @10 coincide.',
    '', 'Earlier reports identified the forward versus reciprocal label mismatch and measured uncached C1 at roughly 2.6 s. C1 and C2 here use the same pinned reranker and NLI models, with NLI abstaining where the original hypothesis rewrite does not apply. See WEIGHT_STUDY.md and EXPERIMENT_REPORT.md for historical runs.',
    '', '## Models and protocol', '',
    'Qwen2.5-0.5B-Instruct q4 runs locally with deterministic greedy decoding. The prompt supplies a topic and asks for one typed decision covering stance and role. This is constrained-vocabulary, topic-guided extraction. It does not discover arbitrary topics or return calibrated confidence. The whole source sentence is retained as evidence. Exact evidence containment is a plumbing check, not evidence that the extracted claim is correct.',
    '', 'MiniLM uses mean pooling and unprefixed text, BGE uses CLS pooling and a query instruction for desired text, and E5 uses mean pooling with query/passage prefixes. All three use q8 ONNX, normalized 384-dimensional vectors and pinned revisions. Cosines are compared only within a model and use bounded raw cosine in matching. There is no calibration of cross-model score magnitudes.',
    '', 'Upstream model cards and licences are [Qwen Apache-2.0](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct), [MiniLM Apache-2.0](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2), [BGE MIT](https://huggingface.co/BAAI/bge-small-en-v1.5), and [E5 MIT](https://huggingface.co/intfloat/e5-small-v2). The tested ONNX revisions are in the JSON.',
    '', '## Extraction', '',
    '| Split | Exact P | Recall | F1 | Valid | Unsupported / predicted | Role accuracy* | Negation accuracy | Hard P / R | Unknown abstention | Accepted / corrected / rejected | Median ms |',
    '|---|---:|---:|---:|---:|---|---:|---:|---|---:|---|---:|'];
  for (const [split, row] of Object.entries(extraction)) {
    lines.push(`| ${split} | ${fmt(row.precision)} | ${fmt(row.recall)} | ${fmt(row.f1)} | ${fmt(row.schemaRate)} | ${row.unsupported}/${row.predicted} | ${fmt(row.roleAccuracy)} | ${fmt(row.negationAccuracy)} (n=${row.negationCount}) | ${fmt(row.hardPrecision)} / ${fmt(row.hardRecall)} | ${fmt(row.abstention)} (n=${row.unknown}) | ${row.accepted} / ${row.corrected} / ${row.rejected} | ${fmt(row.medianMs, 1)} |`);
  }
  lines.push('', '*Role accuracy is conditional on a suggestion and a stated fact. Exact match requires the correct role, value and hard flag. Unsupported counts proposals on unknown/unstated references. In simulated review, a wrong role or unsupported suggestion is rejected. A supported suggestion with the right role can be corrected against the independent reference. Missing suggestions are never filled in. Extracted hard flags have no effect on eligibility.',
    '', '### Extraction errors');
  const errors = run.extraction.filter(row => row.review.status !== 'accepted' && (row.section.reference || row.suggestion));
  for (const item of [...errors.filter(row => row.section.control), ...errors.filter(row => !row.section.control)].slice(0, 14)) {
    lines.push(`- ${item.id} — “${item.section.text}” → ${JSON.stringify(item.raw)}. Expected ${JSON.stringify(item.section.reference)}. Review ${item.review.status}.`);
  }
  if (run.extraction.length) {
    const counts = Object.entries(Object.groupBy(run.extraction, row => row.raw)).map(([value, rows]) => `${JSON.stringify(value)} × ${rows.length}`);
    lines.push('', `Raw response counts were ${counts.join(', ')}. The most frequent code was conditional self, a collapse that valid formatting alone did not detect.`);
  }
  if (run.diagnostic?.length) {
    const codes = { '0': 'unknown', '1': 'yes', '2': 'no', '3': 'conditional' };
    const correct = run.diagnostic.filter(row => codes[row.simplified.trim()] === row.expected).length;
    lines.push('', '### Prompt and batch diagnostic', '',
      `${run.diagnostic.filter(row => row.solo === row.batch).length}/${run.diagnostic.length} original outputs agreed between batch sizes one and two. A simpler stance-only question, given the intended role, got ${correct}/${run.diagnostic.length} values right on these development and control examples. It is exploratory and cannot be compared as a full extraction model or used to revise held-out results.`,
      '', '| Input | Expected stance | Original single | Original batch | Simpler stance-only |', '|---|---|---:|---:|---:|');
    for (const row of run.diagnostic) lines.push(`| ${row.id} | ${row.expected} | ${row.solo} | ${row.batch} | ${row.simplified} |`);
  }
  lines.push('', '## Directional embeddings', '',
    '| Model | Dev forward nDCG | Validation forward | Test forward | Test reverse | Test pair wins | Test oppositions at or above aligned |',
    '|---|---:|---:|---:|---:|---:|---:|');
  for (const [key, item] of Object.entries(semantics)) lines.push(`| ${key} | ${fmt(item.dev.forward)} | ${fmt(item.validation.forward)} | ${fmt(item.test.forward)} | ${fmt(item.test.reverse)} | ${item.test.wins}/${item.test.comparisons} | ${item.test.contradictionsAhead}/12 |`);
  const anomalies = run.semantic.filter(row => row.split === 'test').flatMap(row => {
    const aligned = row.rows.find(item => item.id === 'mutual'), opposite = row.rows.find(item => item.id === 'opposed');
    return opposite.cosine >= aligned.cosine ? [{ ...row, aligned, opposite }] : [];
  });
  lines.push('', '### Contradiction inversions');
  for (const row of anomalies) lines.push(`- ${row.model}, ${row.topic} — “${row.opposite.text}” scored ${fmt(row.opposite.cosine)} versus ${fmt(row.aligned.cosine)} for “${row.aligned.text}”.`);
  lines.push('', '## Reciprocal matching and ablations', '',
    'A and B call the original scorers. D uses reviewed features and category budgets. E adds category cosine only when matched confirmed evidence is missing. E1-shared allows 20% semantic weight inside a confirmed text slot. The original commitment field takes precedence over extracted commitment text. Category-structured controls for reweighting. Category-only, category-bge, and category-e5 test embeddings without extracted features. D-reference uses reference features with the same ranking logic. D-raw uses unreviewed suggestions only as a diagnostic. Extraction-only leaves pairs without both directions unscored. Queries without any scored candidate have no nDCG.',
    '', '| Method | Dev mutual | Validation mutual | Test mutual ± seed SD | Test forward | Test mutual W/T/L | Coverage | Scored/180 | Median ms/query |',
    '|---|---:|---:|---:|---:|---|---:|---:|---:|');
  for (const [method, item] of Object.entries(matching)) {
    const test = item.test;
    const ms = percentile(run.runtime.filter(row => row.method === method).map(row => row.ms), .5);
    lines.push(`| ${method} | ${fmt(item.dev.ndcg)} | ${fmt(item.validation.ndcg)} | ${fmt(test.ndcg)} ± ${fmt(test.sd)} | ${fmt(test.forward)} | ${test.wins}/${test.ties}/${test.losses} | ${fmt(test.coverage)} | ${test.scored}/180 | ${fmt(ms, 4)} |`);
  }
  const overlap = run.records.filter(row => row.method === 'E1' && row.split === 'test')
    .flatMap(row => row.rows.flatMap(item => [item.forward, item.reverse]))
    .filter(direction => direction.breakdown.some(item => item.extracted != null && item.semantic != null)).length;
  lines.push('', `On held-out E1, ${overlap} of 360 directions had both reviewed text evidence and an embedding for the same topic. The suppression rule applies there. Low overlap limits what the E1-shared comparison can establish.`);
  lines.push('', 'Held-out seed means follow the order ' + run.seeds.join(', ') + '.');
  for (const [method, item] of Object.entries(matching)) {
    lines.push(`- ${method} — ${item.test.seeds.map(value => fmt(value)).join(', ')}. ${item.test.directionalDisagreements}/60 queries had different first choices in forward and mutual order.`);
  }
  const matchingFailures = run.records.filter(row => row.split === 'test' && row.seed === 42 && ['D', 'E1', 'E2', 'E3'].includes(row.method) && row.rows[0].id !== 'mutual');
  lines.push('', '### Mutual rank failures on seed 42');
  for (const row of matchingFailures) lines.push(`- ${row.method} ${row.topic} — ranked ${row.rows[0].id} first at ${fmt(row.rows[0].reciprocal)}. Mutual candidate scored ${fmt(row.rows.find(item => item.id === 'mutual').reciprocal)}.`);
  lines.push('', '## Repetition, latency and storage', '',
    `${run.repetition.filter(item => item.identical).length}/${run.repetition.length} ranking repeats had identical scores and ordering. Seeds are sensitivity runs over shared labels. No confidence interval over those seeds is used as a claim about independent populations.`);
  const qwen = run.preprocessing.qwen;
  if (qwen?.repeatRuns?.length) {
    const runs = qwen.repeatRuns.map(items => JSON.stringify(items.map(item => [item.id, item.raw])));
    lines.push(`Greedy Qwen control reruns matched ${runs.filter(item => item === runs[0]).length}/${runs.length} times on the same eight inputs.`);
  }
  lines.push('', '| Model | Load ms | Processing ms | Entries | RSS after load and processing MiB | Float32 vector payload bytes |',
    '|---|---:|---:|---:|---:|---:|');
  for (const [key, item] of Object.entries(run.preprocessing)) {
    const load = typeof item.loadMs === 'object' ? Object.values(item.loadMs).reduce((sum, value) => sum + value, 0) : item.loadMs;
    lines.push(`| ${key} | ${fmt(load, 1)} | ${fmt(item.totalPrimaryMs ?? item.executionMs, 1)} | ${item.entries} | ${fmt(item.rssAfter == null ? null : item.rssAfter / 1048576, 1)} | ${item.vectorBytesFloat32 ?? '—'} |`);
  }
  if (run.preprocessing.cross) {
    const cross = run.preprocessing.cross;
    const nli = cross.stats.find(item => item.key === 'nli');
    lines.push('', `Secondary C evaluation measured ${cross.entries} distinct pair inputs. NLI covered ${nli?.requested ?? 0} of them. Pair signals were precomputed before timed ranking. Cross and NLI batch timings and revisions are in the JSON.`);
  }
  lines.push('', 'Online timings are in-process scoring, vector comparison and sorting of three eligible candidates, after eligibility and preprocessing. No PostgreSQL, HTTP or broad-catalogue latency is implied. RSS is a process snapshot and includes runtime and saved inputs. Vector bytes exclude indexes and row overhead. Qwen processing time sums primary batch time and excludes repeat tests.',
    '', '## Decision', '',
    ...(matching.D && matching.E2 ? [`Reviewed D reached ${fmt(matching.D.test.ndcg)} versus ${fmt(matching.A.test.ndcg)} for A and ${fmt(matching['category-structured'].test.ndcg)} after reweighting structured evidence alone. The reference-feature control reached ${fmt(matching['D-reference'].test.ndcg)}. The gap makes extraction coverage and review quality the first issues to address. E5 had stronger directional ranking than BGE on this fixture bank, while the BGE hybrid ranked higher overall. Those comparisons use different tasks and score distributions.`, ''] : []),
    'Keep eligibility and structured matching as the production path. Test explicit user confirmation as the next step. The current Qwen setup misses negation, so the simulated gains from corrected features are insufficient evidence for adoption. Use category embeddings as a fallback for sparse topics and require a separate test before giving them influence over confirmed evidence. Prioritize newly authored or human-reviewed, multicategory reciprocal cases and a measured review burden. Fine-tuning is premature without independently reviewed training and evaluation data.',
    '', 'The proposed dating-compatibility-pairs corpus lists Apache-2.0 and combines templates, model-judged pairs, and curated synthetic examples. Its binary labels and gendered pair templates could transfer the dataset authors’ assumptions into the model. No weights were fine-tuned on it. [Dataset card](https://huggingface.co/datasets/dipenbhuva/dating-compatibility-pairs)',
    '', '## Availability', '',
    Object.keys(run.unavailable).length ? JSON.stringify(run.unavailable) : 'All configured model outputs were available.',
    'The Docker engine was offline during this run. The database migration and pgvector persistence path were not timed or verified against PostgreSQL.',
    '', 'Raw model generations, annotations, rankings, coverage, category diagnostics, metrics and timing samples are in HYBRID_V2.json and the per-model artifacts. Models and revisions are recorded in the JSON.');
  return { report: lines.join('\n') + '\n', metrics: { extraction, matching, semantics,
    anomalies: { extraction: errors.map(item => item.id), embeddings: anomalies.map(row => [row.model, row.query]),
      matching: matchingFailures.map(row => [row.method, row.query]) } } };
}
