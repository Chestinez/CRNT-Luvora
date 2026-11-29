import { writeFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)];
const fmt = value => value == null ? '—' : Number(value).toFixed(3);
const dcg = grades => grades.reduce((sum, grade, i) => sum + (2 ** grade - 1) / Math.log2(i + 2), 0);
export function metrics(run) {
  const rows = run.results.filter(row => row.split === 'test' && row.repetition === 0);
  return [...new Set(rows.map(row => row.algorithm))].map(algorithm => {
    const own = rows.filter(row => row.algorithm === algorithm);
    const seedMetrics = run.seeds.map(seed => {
      const queries = own.filter(row => row.seed === seed).map(row => {
        const grades = row.judged.filter(item => item.fixture.grade != null).map(item => item.fixture.grade);
        const ideal = dcg([...grades].sort((a, b) => b - a).slice(0, 5));
        return ideal ? dcg(grades.slice(0, 5)) / ideal : null;
      });
      return { seed, judgedNdcg: mean(queries.filter(value => value != null)) };
    });
    const first = own.filter(row => row.seed === run.seeds[0]);
    const contrasts = scenario => first.filter(row => scenario.includes(row.scenario)).map(row => {
      const good = row.judged.find(item => item.fixture.grade === 2);
      const bad = row.judged.find(item => item.fixture.grade === 0);
      return good && bad && good.reciprocal != null && bad.reciprocal != null
        ? Math.sign(good.reciprocal - bad.reciprocal) : null;
    }).filter(value => value != null);
    const compare = scenarios => {
      const values = contrasts(scenarios);
      return { wins: values.filter(v => v > 0).length, ties: values.filter(v => v === 0).length, total: values.length };
    };
    return { algorithm, seedMetrics, judgedNdcg: mean(seedMetrics.map(row => row.judgedNdcg).filter(value => value != null)),
      paraphrase: compare(['paraphrase']), negation: compare(['negation']), reciprocity: compare(['asymmetry', 'complementary']) };
  });
}

export async function report(run, output) {
  const comparison = metrics(run);
  const show = row => `${row.wins}/${row.total} (${row.ties} ties)`;
  const write = (name, body) => writeFile(new URL(name, output), body);
  const first = new Map(run.results.filter(row => row.repetition === 0 && row.seed === run.seeds[0])
    .map(row => [`${row.algorithm}:${row.groupId}`, row]));
  const repeated = run.results.filter(row => row.repetition > 0).map(row => {
    const original = first.get(`${row.algorithm}:${row.groupId}`);
    const overlap = k => row.order.slice(0, k).filter(id => original.order.slice(0, k).includes(id)).length / Math.min(k, row.order.length);
    const scores = new Map(original.judged.map(item => [item.candidateId, item.reciprocal]));
    return { algorithm: row.algorithm, group: row.groupId, repeat: row.repetition + 1,
      exactOrder: row.order.every((id, i) => id === original.order[i]), top5: overlap(5), top10: overlap(10),
      maxScoreDelta: Math.max(...row.judged.map(item => Math.abs((item.reciprocal ?? 0) - (scores.get(item.candidateId) ?? 0)))) };
  });
  const nli = [...first.values()].filter(row => row.algorithm === 'C2' && row.split === 'test').flatMap(row => row.judged)
    .filter(item => item.fixture.contradiction != null && item.forward.nli);
  const nliCounts = { tp: 0, fp: 0, tn: 0, fn: 0 };
  for (const item of nli) {
    const predicted = item.forward.nli.label === 'contradiction';
    nliCounts[predicted ? (item.fixture.contradiction ? 'tp' : 'fp') : (item.fixture.contradiction ? 'fn' : 'tn')]++;
  }
  const { tp, fp, tn, fn } = nliCounts;
  const rawParaphrases = [...first.values()].filter(row => row.algorithm === 'B' && row.split === 'test' && row.scenario === 'paraphrase').map(row => {
    const match = row.judged.find(item => item.fixture.grade === 2);
    const alternative = row.judged.find(item => item.fixture.grade === 0);
    return { group: row.groupId, match: match?.forward.rawCosine, alternative: alternative?.forward.rawCosine };
  }).filter(row => row.match != null && row.alternative != null);
  const rawCrossParaphrases = [...first.values()].filter(row => row.algorithm === 'C1' && row.split === 'test' && row.scenario === 'paraphrase').map(row => {
    const match = row.judged.find(item => item.fixture.grade === 2)?.forward.rawLogit;
    const alternative = row.judged.find(item => item.fixture.grade === 0)?.forward.rawLogit;
    return { match, alternative };
  }).filter(row => row.match != null && row.alternative != null);
  const falsePositives = nli.filter(item => !item.fixture.contradiction && item.forward.nli.label === 'contradiction');
  const ratio = (a, b) => b ? a / b : null;
  const failures = [...first.values()].filter(row => row.split !== 'dev').flatMap(row => {
    const good = row.judged.find(item => item.fixture.grade === 2);
    return row.judged.filter(item => item.fixture.grade === 0 && good && item.rank < good.rank)
      .map(item => ({ row, item, good }));
  });
  const anomalies = [...first.values()].filter(row => row.algorithm === 'B' || row.algorithm === 'C1')
    .flatMap(row => row.judged.filter(item => item.fixture.contradiction &&
      (row.algorithm === 'B' ? item.forward.rawCosine >= 0.65 : item.forward.rawLogit >= 0))
      .map(item => `- ${row.algorithm}, ${item.fixture.id} — cosine ${fmt(item.forward.rawCosine)}, relevance logit ${fmt(item.forward.rawLogit)}. ${item.fixture.rationale}`));
  anomalies.push(...repeated.filter(row => !row.exactOrder || row.maxScoreDelta > 1e-6)
    .map(row => `- ${row.algorithm}, ${row.group}, repeat ${row.repeat} — ranking or score differed (delta ${row.maxScoreDelta}).`));
  const perf = ['| Population | Method | Eligible | Median ms | p95 ms |', '|---:|---|---:|---:|---:|'];
  for (const size of new Set(run.benchmarks.map(row => row.population))) {
    for (const algorithm of comparison.map(row => row.algorithm)) {
      const samples = run.benchmarks.filter(row => row.population === size && row.algorithm === algorithm);
      if (samples.length) perf.push(`| ${size} | ${algorithm} | ${samples[0].eligibleCount} | ${fmt(percentile(samples.map(s => s.ms), .5))} | ${fmt(percentile(samples.map(s => s.ms), .95))} |`);
    }
  }
  const runtime = run.inference.map(row => `| ${row.key} | ${row.workload ?? 'challenge'} | ${row.fresh} | ${row.requested} | ${row.inferred} | ${row.cacheHits} | ${row.batches} | ${fmt(row.inferenceMs)} |`);
  const inferenceRows = ['| Model | Workload | Bypassed cache | Inputs | Unique inferred | Cache hits | Batches | ms |',
    '|---|---|---|---:|---:|---:|---:|---:|', ...runtime];
  const quality = ['| Method | Judged nDCG | Paraphrase wins | Negation wins | Reciprocity wins |',
    '|---|---:|---|---|---|', ...comparison.map(row =>
      `| ${row.algorithm} | ${fmt(row.judgedNdcg)} | ${show(row.paraphrase)} | ${show(row.negation)} | ${show(row.reciprocity)} |`)];
  const stable = repeated.length ? `${repeated.filter(row => row.exactOrder).length}/${repeated.length} identical complete rankings. Worst top-10 overlap ${fmt(Math.min(...repeated.map(row => row.top10)))}. Maximum judged score delta ${Math.max(...repeated.map(row => row.maxScoreDelta))}.` : 'This preset did not repeat scoring.';
  const issues = [...Object.entries(run.unavailable).map(([key, reason]) => `- ${key} — ${reason}`), ...(run.error ? [`- Runtime error — ${run.error}`] : [])];
  const seedTable = ['| Method | ' + run.seeds.join(' | ') + ' |', '|---|' + run.seeds.map(() => '---:|').join(''),
    ...comparison.map(row => `| ${row.algorithm} | ${row.seedMetrics.map(s => fmt(s.judgedNdcg)).join(' | ')} |`)];
  const main = [
    '# Luvora algorithm experiment', `Run ${run.id} · ${run.preset} · ${run.timestamp}`,
    '## Design', 'A uses the existing structured reciprocal scorer. B adds 20% clamped embedding cosine. C1 adds 10% sigmoid-scaled MS MARCO relevance. C2 discounts both text components by the NLI contradiction output. Each direction is blended separately and combined by harmonic mean. Hard eligibility is shared. Missing modality weights are renormalized.',
    'Labels were authored before inference. Development and stress groups are separated from held-out queries. Metrics use judged candidates only because distractors are unlabelled. Each query has at most three judged candidates, so judged nDCG@5 and @10 coincide. Scenario wins compare the grade-2 and grade-0 cases on the first seed. No confidence interval is justified by this small, shared label set.',
    '## Held-out comparison', quality.join('\n'),
    ...(rawParaphrases.length ? ['### Embeddings in isolation',
      `Raw forward cosine preferred the aligned paraphrase over the grade-0 comparison in ${rawParaphrases.filter(row => row.match > row.alternative).length}/${rawParaphrases.length} cases. The full hybrid is evaluated separately because structured features and the reverse direction also affect rank.`,
      ...rawParaphrases.map(row => `- ${row.group} — aligned cosine ${fmt(row.match)}, grade-0 cosine ${fmt(row.alternative)}.`),
      ...(rawCrossParaphrases.length ? [`Raw forward Cross-Encoder relevance preferred the aligned paraphrase in ${rawCrossParaphrases.filter(row => row.match > row.alternative).length}/${rawCrossParaphrases.length} cases. This is a grade-2 vs grade-0 comparison and does not assess the ordering of partial matches.`] : [])] : []),
    '## NLI contradictions', nli.length ? `Among ${nli.length} supported, labelled forward cases, TP ${tp}, FP ${fp}, TN ${tn}, FN ${fn}. Precision ${fmt(ratio(tp, tp + fp))}, recall ${fmt(ratio(tp, tp + fn))}, F1 ${fmt(ratio(2 * tp, 2 * tp + fp + fn))}, FPR ${fmt(ratio(fp, fp + tn))}, FNR ${fmt(ratio(fn, fn + tp))}. Unsupported hypothesis rewrites abstain.` : 'No measured NLI classifications.',
    ...falsePositives.map(item => `- ${item.fixture.id} — “${item.fixture.self}” triggered a contradiction score of ${fmt(item.forward.nli.contradiction)}. Label rationale: ${item.fixture.rationale}`),
    '## Stability and population sensitivity', stable, seedTable.join('\n'),
    'Seeds change structured traits and distractors while reusing the same text judgments. Most structured traits vary independently of text labels to isolate the added text signal. This measures sensitivity to synthetic inputs, not generalization to new language or people.',
    '## Performance', perf.join('\n'), 'These are in-memory eligibility, scoring and sorting timings with precomputed text signals on three candidates. See PERFORMANCE_BENCHMARKS.md for separate model costs. No full 10,000-candidate pair inference or database timing is implied.',
    '## Failure review', `${failures.length} grade-0 cases outranked the grade-2 case across the held-out and stress groups on the first seed. See FAILURE_CASES.md and ANOMALIES.md for inputs and scores.`,
    '## Engineering recommendation', 'Keep structured reciprocal eligibility and scoring as the default. Evaluate B as a bounded opt-in signal. Test C selectively on ambiguous or close pairs before using it in the online feed. Review contradiction false positives and false negatives separately. These synthetic labels do not measure romantic outcomes.',
    '## Run status', issues.length ? issues.join('\n') : 'All configured model stages completed.',
    `Dataset SHA-256: ${run.datasetHash}. CPU: ${run.environment.cpu}. Model revisions, batch size, timing samples, per-query scores and weight sweep are in the run JSON.`,
  ].join('\n\n');
  await Promise.all([
    write('EXPERIMENT_REPORT.md', main + '\n'),
    write('ALGORITHM_COMPARISON.csv', ['algorithm,seed,judged_ndcg', ...comparison.flatMap(row =>
      row.seedMetrics.map(seed => `${row.algorithm},${seed.seed},${seed.judgedNdcg}`))].join('\n') + '\n'),
    write('REPEATED_RUN_ANALYSIS.csv', ['algorithm,group,repeat,exact_order,top5_overlap,top10_overlap,max_score_delta',
      ...repeated.map(row => Object.values(row).join(','))].join('\n') + '\n'),
    write('ANOMALIES.md', `# Flagged cases\n\nRun ${run.id}. High relevance on contradiction is flagged for review.\n\n${anomalies.join('\n') || 'No cases crossed the configured flags.'}\n`),
    write('FAILURE_CASES.md', `# Grade-0 profiles above grade-2 profiles\n\nRun ${run.id}.\n\n${failures.map(({ row, item, good }) =>
      `### ${row.algorithm} · ${item.fixture.id}\n\nDesired: ${item.fixture.desired}\n\nCandidate: ${item.fixture.self}\n\nReverse: ${item.fixture.candidateDesired} → ${item.fixture.viewerSelf}\n\nReason: ${item.fixture.rationale}\n\nRank ${item.rank} (${fmt(item.reciprocal)}) versus rank ${good.rank} (${fmt(good.reciprocal)}). Forward ${fmt(item.forward.combined)}, reverse ${fmt(item.reverse.combined)}, coverage ${fmt(item.coverage)}. Structured traits: ${JSON.stringify(item.candidateTraits)}.\n`).join('\n')}\n`),
    write('PERFORMANCE_BENCHMARKS.md', `# Performance\n\nRun ${run.id}.\n\n${perf.join('\n')}\n\nModel initialization ms: ${JSON.stringify(run.loadMs)}. This can include first-time download.\n\n${inferenceRows.join('\n')}\n`),
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = new URL('./results/', import.meta.url);
  const run = JSON.parse(await readFile(new URL('latest.json', output), 'utf8'));
  await report(run, output);
}
