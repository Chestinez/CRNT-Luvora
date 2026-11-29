import { performance } from 'node:perf_hooks';
import { modelVersion, models } from './hybrid-models.js';

const labels = {
  '1': { role: 'self', value: 'yes' }, '2': { role: 'self', value: 'no' },
  '3': { role: 'self', value: 'conditional' }, '4': { role: 'desired', value: 'yes' },
  '5': { role: 'desired', value: 'no' }, '6': { role: 'desired', value: 'conditional' },
  '7': { role: 'desired', value: 'yes', hard: true }, '8': { role: 'desired', value: 'no', hard: true },
};

function prompt(section) {
  return [{ role: 'user', content: `Classify the statement about the given topic. Output exactly one digit.
0 unstated, unrelated or undecided
1 speaker likes or wants it
2 speaker dislikes or rejects it
3 speaker accepts it only sometimes or under a condition
4 speaker prefers it in a partner
5 speaker prefers a partner without it
6 speaker conditionally prefers it in a partner
7 speaker strictly requires it in a partner
8 speaker strictly requires a partner without it
For example topic cats: "I have not decided about cats" -> 0. "I would love to adopt a cat" -> 1. "I only date people who want cats" -> 7.
Topic: ${JSON.stringify(section.topic)}
Statement: ${JSON.stringify(section.text)}
Digit:` }];
}

export function parseExtraction(section, raw) {
  const code = raw.trim().match(/^([0-8])(?:\s|[.\n]|$)/u)?.[1];
  const result = labels[code];
  return { id: section.id, raw, valid: code != null, suggestion: result ? {
    featureKey: section.topic, category: section.category, role: result.role, value: result.value,
    hard: result.hard ?? false, evidence: section.text, confidence: null, reviewStatus: 'pending',
    model: models.qwen.id, version: modelVersion('qwen'),
  } : null };
}

export async function extractHybrid(engine, sections, batchSize = 2) {
  const result = [];
  for (let i = 0; i < sections.length; i += batchSize) {
    const batch = sections.slice(i, i + batchSize);
    const start = performance.now();
    const output = await engine.pipe(batch.map(prompt), { max_new_tokens: 2, do_sample: false,
      return_full_text: false, pad_token_id: engine.pipe.tokenizer.pad_token_id });
    const msPerDescription = (performance.now() - start) / batch.length;
    result.push(...batch.map((section, j) => {
      const generated = output[j][0].generated_text;
      const raw = typeof generated === 'string' ? generated : generated.at(-1).content;
      return { ...parseExtraction(section, raw), msPerDescription };
    }));
  }
  return result;
}

export function simulatedReview(section, suggestion) {
  if (!suggestion) return { status: 'missing', feature: null };
  if (!section.reference || suggestion.role !== section.reference.role) return { status: 'rejected', feature: null };
  const status = suggestion.value === section.reference.value && suggestion.hard === section.reference.hard ? 'accepted' : 'corrected';
  return { status, feature: { ...suggestion, ...section.reference, reviewStatus: status } };
}
