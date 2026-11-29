const fmt = (value, digits = 3) => value == null ? '—' : value.toFixed(digits);
const pct = weight => `${Math.round(weight * 100)}%`;
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const scoreFor = (item, mode) => mode === 'forward' || mode === 'reverse' ? item[mode].score : item[mode];
const labelFor = (item, mode) => item.label[mode === 'arithmetic' ? 'reciprocal' : mode];
const tolerance = 1e-12;

function quality(rows, mode) {
  let wins = 0, ties = 0, losses = 0;
  const scores = [];
  for (const row of rows) {
    const candidates = row.candidates.filter(item => labelFor(item, mode) != null && scoreFor(item, mode) != null)
      .sort((a, b) => scoreFor(b, mode) - scoreFor(a, mode));
    if (new Set(candidates.map(item => labelFor(item, mode))).size < 2) continue;
    const gains = candidates.map(item => 2 ** labelFor(item, mode) - 1);
    const dcg = values => values.reduce((sum, gain, i) => sum + gain / Math.log2(i + 2), 0);
    const adjusted = [...gains];
    for (let i = 0; i < candidates.length;) {
      let j = i + 1;
      while (j < candidates.length && Math.abs(scoreFor(candidates[i], mode) - scoreFor(candidates[j], mode)) <= tolerance) j++;
      adjusted.fill(mean(gains.slice(i, j)), i, j);
      i = j;
    }
    scores.push(dcg(adjusted) / dcg([...gains].sort((a, b) => b - a)));
    for (const a of candidates) for (const b of candidates) {
      if (labelFor(a, mode) <= labelFor(b, mode)) continue;
      const delta = scoreFor(a, mode) - scoreFor(b, mode);
      if (Math.abs(delta) <= tolerance) ties++;
      else if (delta > 0) wins++;
      else losses++;
    }
  }
  return { ndcg: mean(scores), wins, ties, losses };
}

function summary(rows, seeds, mode) {
  const values = seeds.map(seed => quality(rows.filter(row => row.seed === seed), mode).ndcg).filter(value => value != null);
  const center = mean(values);
  const sd = values.length > 1 ? Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1)) : null;
  return { center, sd, values, ...quality(rows, mode) };
}
const stat = value => value.center == null ? '—' : `${fmt(value.center)} ± ${fmt(value.sd)}`;
const pick = (study, strategy, weight, split) => study.rows.filter(row =>
  row.strategy === strategy && row.weight === weight && row.split === split);
const nearest = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];

export function renderWeightReport(study, groups) {
  const lines = ['# Luvora semantic weighting follow-up', '',
    `Frozen source run \`${study.sourceId}\`. Fixture SHA-256 \`${study.datasetHash}\`. Seeds ${study.seeds.join(', ')}. ONNX revisions and all per-candidate scores/ranks are in WEIGHT_STUDY.json.`,
    '', '## Original paraphrase rankings', '',
    'Seed 42, original B at 80/20. S and H are structured and hybrid directional scores. Text scores are original cosine values. Structured mutual is the harmonic mean of S → and S ←. Rank is over the complete eligible pool. Grade judges the forward text only.'];
  for (const row of study.original) {
    const group = groups.find(item => item.id === row.groupId);
    lines.push('', `### ${row.groupId}`, '', `Viewer wanted “${group.desired}”`, '',
      '| Candidate text | Grade | S → | S ← | Structured mutual | Text → | Text ← | H → | H ← | Mutual | Coverage | Rank |',
      '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const item of row.judged) {
      const f = item.forward, r = item.reverse, mutual = 2 * f.structured * r.structured / (f.structured + r.structured);
      lines.push(`| ${item.fixture.self} | ${item.fixture.grade} | ${[f.structured, r.structured, mutual, f.rawCosine, r.rawCosine,
        f.combined, r.combined, item.reciprocal, item.coverage].map(value => fmt(value)).join(' | ')} | ${item.rank} |`);
    }
    const match = row.judged.find(item => item.fixture.grade === 2);
    for (const rival of row.judged.filter(item => item !== match)) {
      const forward = match.forward.combined - rival.forward.combined;
      const reverse = match.reverse.combined - rival.reverse.combined;
      const structured = .8 * (match.forward.structured - rival.forward.structured);
      const text = .2 * (match.forward.rawCosine - rival.forward.rawCosine);
      const arithmeticDelta = (forward + reverse) / 2;
      const reverseByFeature = match.reverse.components.map(component => {
        const other = rival.reverse.components.find(value => value.key === component.key);
        return [component.key, other ? .8 * component.weight * (component.score - other.score) : 0];
      }).filter(([, delta]) => Math.abs(delta) > tolerance);
      lines.push('', `Grade 2 vs grade ${rival.fixture.grade}. Forward margin ${fmt(forward)} = ${fmt(structured)} structured + ${fmt(text)} text. Reverse margin ${fmt(reverse)} comes entirely from structured fit because reverse text is shared. Reciprocal margin ${fmt(match.reciprocal - rival.reciprocal)}, arithmetic margin ${fmt(arithmeticDelta)}. ${forward > 0 && match.reciprocal < rival.reciprocal ? 'The reverse structured deficit overturns the forward lead.' : match.reciprocal > rival.reciprocal ? 'The forward lead survives the reverse deficit.' : 'The candidate trails after blending.'}`);
      lines.push(`Reverse weighted feature margins — ${reverseByFeature.map(([feature, delta]) => `${feature} ${fmt(delta)}`).join(', ')}.`);
    }
  }
  lines.push('', '## Evaluation and scaling', '',
    'Directional grades judge only the stated forward behavior. The identical forward descriptions in complement and reverse are ties even though the reciprocal labels differ. The two-way metric is restricted to complement and reverse in held-out, and few in stress. Each uses two profiles with identical structured scores and independently judged agreement in both text directions. Other examples lack an independently justified whole-match ordering. Reverse grades and all overlays are in weight-labels.js.',
    '', 'All methods share the original eligibility pool and frozen cosine outputs. Null scores remain visible in the study data with an unavailable rank. At global 100%, unlabelled distractors without text are unscored, so full-pool rank jumps at that endpoint are not like-for-like.',
    '', `Original uses clamped cosine. Scaled linearly maps the development forward cosine anchors ${fmt(study.anchors.low)} and ${fmt(study.anchors.high)} to 0 and 1, clipping outside. The same map applies to both directions. This is a bounded score transform, with no probability interpretation. The weights are fixed before held-out evaluation.`,
    '', 'Category shares the existing feature slot where the text plausibly overlaps communication, planning, sociability, interests, or commitment. At a 20% setting the communication slot stays 20% of the overall score, with 4% given to text. Independent categories use the global blend. Budget is the global blend with that same effective text weight on overlap cases, isolating the effect of where the weight came from.',
    '', '## Full sweep', '',
    'Cells show mean tie-aware judged nDCG ± sample SD across seeds. Tied scores receive the expected gain across tied positions. The held-out reciprocal column uses two controlled queries per seed. The arithmetic mean is a diagnostic using the same directional scores. Seeds vary structured traits, while the text labels are shared.',
    '', '| Method | Weight | Dev forward | Test forward | Test reciprocal | Test arithmetic | Stress forward | Stress reciprocal | Test scorable / eligible |',
    '|---|---:|---|---|---|---|---|---|---:|');
  const strategies = [...new Set(study.rows.map(row => row.strategy))];
  for (const strategy of strategies) for (const weight of study.weights) {
    const dev = pick(study, strategy, weight, 'dev'), test = pick(study, strategy, weight, 'test');
    const stress = pick(study, strategy, weight, 'stress');
    const scorable = test.reduce((sum, row) => sum + row.scorable, 0);
    const eligible = test.reduce((sum, row) => sum + row.eligible, 0);
    lines.push(`| ${strategy} | ${pct(weight)} | ${stat(summary(dev, study.seeds, 'forward'))} | ${stat(summary(test, study.seeds, 'forward'))} | ${stat(summary(test, study.seeds, 'reciprocal'))} | ${stat(summary(test, study.seeds, 'arithmetic'))} | ${stat(summary(stress, study.seeds, 'forward'))} | ${stat(summary(stress, study.seeds, 'reciprocal'))} | ${scorable}/${eligible} |`);
  }
  lines.push('', `Repeatability: ${study.comparisons - study.instability.length}/${study.comparisons} repeated configurations matched in all ranks and numeric scores. Repeats reran ranking on identical inputs. They reused frozen inference outputs by design.`,
    '', '### Original paraphrase rank trajectories', '',
    'Full-pool reciprocal rank at each global weight, seed 42. Each cell shows grades 2 / 1 / 0 in that order.',
    '', `| Challenge | Scaling | ${study.weights.map(pct).join(' | ')} |`,
    `|---|---|${study.weights.map(() => '---:|').join('')}`);
  for (const original of study.original) for (const strategy of ['original', 'scaled']) {
    const trajectory = study.weights.map(weight => {
      const row = pick(study, strategy, weight, 'test').find(item => item.seed === study.seeds[0] && item.group === original.groupId);
      return [2, 1, 0].map(grade => row.candidates.find(item => item.label.forward === grade)?.ranks.reciprocal ?? '—').join(' / ');
    });
    lines.push(`| ${original.groupId} | ${strategy} | ${trajectory.join(' | ')} |`);
  }
  lines.push('', '### Where the reverse text signal fails', '',
    'Seed 42, pure original cosine. These comparisons hold the structured scores fixed. The two held-out pairs have identical forward text within each pair.');
  for (const row of study.rows.filter(item => item.seed === study.seeds[0] && item.strategy === 'original' &&
    item.weight === 1 && ['complement', 'reverse', 'few'].includes(item.group))) {
    const aligned = row.candidates.find(item => item.label.reciprocal === 2);
    const conflict = row.candidates.find(item => item.label.reciprocal === 0);
    lines.push(`- ${row.group} (${row.split}) — aligned and conflicting reverse cosine ${fmt(aligned.reverse.semantic)} vs ${fmt(conflict.reverse.semantic)}. Mutual score ${fmt(aligned.reciprocal)} vs ${fmt(conflict.reciprocal)}.`);
  }
  lines.push(
    '', '## Development choices and held-out failures', '',
    'For each strategy, choose the smallest weight within 0.02 mean forward nDCG of the best development setting. This is a descriptive development selection on four queries. There are no development queries with independent reciprocal labels, so no reciprocal weight is fitted. Candidate data below are held-out only.');
  for (const strategy of strategies) {
    const development = study.weights.map(weight => ({ weight,
      value: summary(pick(study, strategy, weight, 'dev'), study.seeds, 'forward').center }));
    const peak = Math.max(...development.map(item => item.value));
    const chosen = development.find(item => item.value >= peak - .02);
    const test = pick(study, strategy, chosen.weight, 'test');
    const directional = summary(test, study.seeds, 'forward');
    const reciprocal = summary(test, study.seeds, 'reciprocal');
    lines.push('', `### ${strategy} at ${pct(chosen.weight)}`, '',
      `Dev ${fmt(chosen.value)}. Held-out forward by seed ${directional.values.map(value => fmt(value)).join(', ')}. Reciprocal by seed ${reciprocal.values.map(value => fmt(value)).join(', ')}. Forward W/T/L ${directional.wins}/${directional.ties}/${directional.losses}. Reciprocal W/T/L ${reciprocal.wins}/${reciprocal.ties}/${reciprocal.losses}.`);
    for (const mode of ['forward', 'reciprocal']) {
      const failures = test.filter(row => row.seed === study.seeds[0]).flatMap(row => row.candidates.flatMap(a =>
        row.candidates.filter(b => labelFor(a, mode) === 2 && labelFor(b, mode) === 0 &&
          scoreFor(a, mode) - scoreFor(b, mode) <= tolerance).map(b =>
          `- ${mode}, ${a.id} vs ${b.id} — ${fmt(scoreFor(a, mode))} vs ${fmt(scoreFor(b, mode))}, ranks ${a.ranks[mode]} and ${b.ranks[mode]}.`)));
      lines.push(...(failures.length ? failures : [`- No grade-2 vs grade-0 ${mode} inversions or ties on the first seed.`]));
    }
  }
  lines.push('', '## Overlap and influence', '',
    `In the controlled duplication check, one shared preference moves from 0.4 to 0.8 in both encodings while everything else stays fixed. Its score impact is ${fmt(study.duplication.global)} in the global 80/20 blend, ${fmt(study.duplication.category)} inside the existing slot, and ${fmt(study.duplication.budget)} in the budget control. This measures possible amplification when the signals duplicate. It does not estimate redundancy on real users.`,
    '', '| 20% method, held-out overlap cases | Forward nDCG | Reciprocal nDCG |', '|---|---|---|');
  const overlapBaseline = pick(study, 'original', 0, 'test').filter(row => row.slot);
  lines.push(`| Structured (0%) | ${stat(summary(overlapBaseline, study.seeds, 'forward'))} | ${stat(summary(overlapBaseline, study.seeds, 'reciprocal'))} |`);
  for (const strategy of strategies) {
    const rows = pick(study, strategy, .2, 'test').filter(row => row.slot);
    lines.push(`| ${strategy} | ${stat(summary(rows, study.seeds, 'forward'))} | ${stat(summary(rows, study.seeds, 'reciprocal'))} |`);
  }
  lines.push('', '## Timings', '');
  if (study.benchmark.samples) {
    const bench = study.benchmark;
    lines.push(`Offline embedding generation took ${fmt(bench.offlineEmbeddingMs, 1)} ms for ${bench.textCount} distinct descriptions. Model load time is separate and recorded in JSON. The online simulation uses ${bench.samples[0].candidates} eligible profiles with dense synthetic text, real in-memory vector comparisons, and the existing Cross-Encoder. Five samples per method after warmup. C is C1 without NLI. The timed path includes filtering and sorting, with no HTTP or database round trip.`,
      '', '| Method | Median ms | p95 ms | Inferred pairs/request | Cache hits/request |', '|---|---:|---:|---:|---:|');
    for (const method of ['A', 'B', 'C cached', 'C uncached']) {
      const samples = bench.samples.filter(row => row.method === method);
      const durations = samples.map(row => row.ms);
      lines.push(`| ${method} | ${fmt(nearest(durations, .5), 1)} | ${fmt(nearest(durations, .95), 1)} | ${samples[0].inferred} | ${samples[0].cacheHits} |`);
    }
    const orders = bench.samples.filter(row => row.method.startsWith('C')).map(row => JSON.stringify(row.order));
    lines.push('', `Cached and uncached C order matched in ${orders.filter(order => order === orders[0]).length}/${orders.length} samples. With five samples p95 is the observed maximum.`);
  } else lines.push(`Benchmark unavailable. ${JSON.stringify(study.benchmark)}`);
  lines.push('', '## Recommendation', '',
    'The original headline conflated forward labels with mutual rankings. Within the three paraphrase cases, the reverse structured gap drives the reversals, and the quiet-weekend cosine adds a real language error. Replacing harmonic with arithmetic does not fix the grade-2 versus grade-0 ordering in these examples. The controlled two-way cases expose a separate reverse cosine error, so raising the text weight alone is insufficient.',
    '', 'Retain the structured baseline and collect new independently judged directional and two-way cases before changing the default. The category blend bounds duplicated evidence, but the near match with the budget control makes a smaller text budget a plausible explanation for most of its ranking difference. Treat pure semantic weight as an ablation because it leaves profiles without text unscored. Use selective Cross-Encoder inference only where its measured gains justify uncached cost. A synthetic match label describes the fixture and cannot establish real dating outcomes.');
  return lines.join('\n') + '\n';
}
