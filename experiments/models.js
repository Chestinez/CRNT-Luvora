import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const specs = {
  embedding: ['Xenova/all-MiniLM-L6-v2', '751bff37182d3f1213fa05d7196b954e230abad9'],
  cross: ['Xenova/ms-marco-MiniLM-L-6-v2', 'a09144355adeed5f58c8ed011d209bf8ee5a1fec'],
  nli: ['Xenova/nli-deberta-v3-xsmall', '2a4f614a701367a02d51389039afc998faeda637'],
};
export const dimensions = 384;
export const maxTokens = 128;
export const dtype = 'q8';
export const version = key => `${specs[key][1]}:${dtype}:tokens${maxTokens}:v1`;
export const hash = value => createHash('sha256').update(value).digest('hex');
export const clean = text => text.normalize('NFC').trim().replace(/\s+/gu, ' ');

export async function createInference(keys, batchSize = 8) {
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error('Batch size must be a positive integer');
  const { AutoTokenizer, AutoModel, AutoModelForSequenceClassification, mean_pooling, env } =
    await import('@huggingface/transformers');
  env.cacheDir = fileURLToPath(new URL('./.model-cache/', import.meta.url));
  env.backends.onnx.wasm.numThreads = 1;
  const engines = new Map(), caches = new Map(), loadMs = {}, unavailable = {};
  for (const key of keys) {
    const [modelId, revision] = specs[key];
    const start = performance.now();
    try {
      const tokenizer = await AutoTokenizer.from_pretrained(modelId, { revision });
      const Model = key === 'embedding' ? AutoModel : AutoModelForSequenceClassification;
      const model = await Model.from_pretrained(modelId, { revision, device: 'cpu', dtype, session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 } });
      tokenizer.model_max_length = maxTokens;
      engines.set(key, { tokenizer, model });
      caches.set(key, new Map());
      loadMs[key] = performance.now() - start;
    } catch (error) {
      unavailable[key] = error.message;
      console.error(`${key}: ${error.message}`);
    }
  }
  const stats = [];
  return {
    available: key => engines.has(key),
    loadMs, unavailable, stats,
    async run(key, inputs, { fresh = false, workload = 'challenge' } = {}) {
      const engine = engines.get(key);
      if (!engine) throw new Error(`Model unavailable: ${key}`);
      const normalized = inputs.map(input => input.map(clean));
      const ids = normalized.map(input => hash(JSON.stringify([version(key), input])));
      const cache = fresh ? new Map() : caches.get(key);
      const pending = new Map();
      normalized.forEach((input, i) => {
        if (!cache.has(ids[i])) pending.set(ids[i], input);
      });
      const entries = [...pending];
      let inferenceMs = 0, batches = 0;
      for (let i = 0; i < entries.length; i += batchSize) {
        const batch = entries.slice(i, i + batchSize);
        const start = performance.now();
        const options = { padding: true, truncation: true, max_length: maxTokens };
        if (key !== 'embedding') options.text_pair = batch.map(([, input]) => input[1]);
        const tokens = engine.tokenizer(batch.map(([, input]) => input[0]), options);
        const output = await engine.model(tokens);
        let values;
        if (key === 'embedding') {
          values = mean_pooling(output.last_hidden_state, tokens.attention_mask).normalize(2, 1).tolist();
          if (values.some(value => value.length !== dimensions || value.some(n => !Number.isFinite(n)))) {
            throw new Error('Unexpected embedding dimensions or values');
          }
        } else if (key === 'cross') {
          values = output.logits.tolist().map(row => row[0]);
        } else {
          const labels = Object.values(engine.model.config.id2label ?? {}).map(label => label.toLowerCase());
          if (!['contradiction', 'entailment', 'neutral'].every(label => labels.includes(label))) {
            throw new Error('NLI model does not expose the expected labels');
          }
          values = output.logits.tolist().map(row => {
            const exps = row.map(value => Math.exp(value - Math.max(...row)));
            const total = exps.reduce((a, b) => a + b);
            const probabilities = Object.fromEntries(labels.map((label, j) => [label, exps[j] / total]));
            return { label: labels[exps.indexOf(Math.max(...exps))], ...probabilities };
          });
        }
        batch.forEach(([id], j) => cache.set(id, values[j]));
        inferenceMs += performance.now() - start;
        batches++;
      }
      stats.push({ key, workload, fresh, requested: ids.length, inferred: entries.length,
        cacheHits: ids.filter(id => !pending.has(id)).length, batches, inferenceMs });
      return ids.map(id => cache.get(id));
    },
    async dispose() {
      await Promise.all([...engines.values()].map(engine => engine.model.dispose()));
    },
  };
}
