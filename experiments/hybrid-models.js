import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { specs } from './models.js';

export const models = {
  mini: { id: specs.embedding[0], revision: specs.embedding[1], dtype: 'q8', pool: 'mean', limit: 256, license: 'Apache-2.0' },
  bge: { id: 'Xenova/bge-small-en-v1.5', revision: 'ea104dacec62c0de699686887e3f920caeb4f3e3', dtype: 'q8', pool: 'cls', limit: 512, license: 'MIT' },
  e5: { id: 'Xenova/e5-small-v2', revision: '02af79985278377e65c724a76275707cb0333c70', dtype: 'q8', pool: 'mean', limit: 512, license: 'MIT' },
  qwen: { id: 'onnx-community/Qwen2.5-0.5B-Instruct', revision: '22942cb7d7ba4cc81bb4673549ca4d4614469b5e',
    dtype: 'q4', license: 'Apache-2.0 (upstream)', promptVersion: 'v1' },
};
export const modelVersion = key => `${models[key].revision}:${models[key].dtype}:${models[key].promptVersion ?? models[key].limit}`;

export async function loadHybridModel(key) {
  const library = await import('@huggingface/transformers');
  library.env.cacheDir = fileURLToPath(new URL('./.model-cache/', import.meta.url));
  const start = performance.now();
  const spec = models[key];
  const type = key === 'qwen' ? 'text-generation' : 'feature-extraction';
  const pipe = await library.pipeline(type, spec.id, { revision: spec.revision, dtype: spec.dtype, device: 'cpu',
    session_options: { intraOpNumThreads: 3, interOpNumThreads: 1 } });
  pipe.tokenizer.model_max_length = spec.limit ?? 1024;
  return { pipe, loadMs: performance.now() - start, close: () => pipe.dispose() };
}

export function formatEmbedding(key, role, text) {
  if (key === 'e5') return `${role === 'desired' ? 'query' : 'passage'}: ${text}`;
  if (key === 'bge' && role === 'desired') return `Represent this sentence for searching relevant passages: ${text}`;
  return text;
}

export async function embedHybrid(engine, key, items) {
  const result = [];
  for (let i = 0; i < items.length; i += 12) {
    const batch = items.slice(i, i + 12).map(item => formatEmbedding(key, item.role, item.text));
    const output = await engine.pipe(batch, { pooling: models[key].pool, normalize: true });
    result.push(...output.tolist());
  }
  if (result.some(vector => vector.length !== 384 || vector.some(value => !Number.isFinite(value)))) {
    throw new Error(`Unexpected embedding output for ${key}`);
  }
  return result;
}
