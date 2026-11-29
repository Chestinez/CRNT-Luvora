import { writeFile } from 'node:fs/promises';
import { loadHybridModel, modelVersion } from './hybrid-models.js';
import { extractHybrid } from './hybrid-extract.js';
import { cards, sections, fixtureHash } from './hybrid-dataset.js';

// Small exploratory diagnostic. These outputs never enter D or E.
const samples = [cards[0].desired, cards[0].yes, cards[0].no, cards[0].partial, ...sections.filter(item => item.control)];
const engine = await loadHybridModel('qwen');
try {
  const solo = await extractHybrid(engine, samples, 1);
  const batch = await extractHybrid(engine, samples, 2);
  const simplified = [];
  for (const section of samples) {
    const role = section.reference?.role ?? section.role;
    const subject = role === 'desired' ? 'a desired partner' : 'the writer themself';
    const prompt = [{ role: 'user', content: `Does this statement say ${subject} wants or likes ${section.topic}?
Statement: ${JSON.stringify(section.text)}
Answer 1 for yes, 2 for no, 3 for conditional, or 0 for unclear. Output just the number.` }];
    const [result] = await engine.pipe(prompt, { max_new_tokens: 2, do_sample: false, return_full_text: false });
    const output = result.generated_text;
    simplified.push(typeof output === 'string' ? output : output.at(-1).content);
  }
  const rows = samples.map((section, i) => ({ id: section.id, expected: section.reference?.value ?? 'unknown',
    solo: solo[i].raw, batch: batch[i].raw, simplified: simplified[i] }));
  await writeFile(new URL('./results/HYBRID_V2_diagnostic.json', import.meta.url), JSON.stringify({
    fixtureHash, version: modelVersion('qwen'), rows,
  }));
  console.table(rows);
} finally {
  await engine.close();
}
