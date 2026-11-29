import { parentPort } from 'node:worker_threads';
import { evidenceCandidates, explicitRole } from './profile-understanding.js';
import { stagedModel, stagedSuggestions, stagedVersion } from './profile-model.js';
import { loadHybridModel, embedHybrid, models, modelVersion } from '../experiments/hybrid-models.js';

const embedders = new Map();
async function embeddings(text, role) {
  const groups = new Map();
  for (const item of evidenceCandidates(text, role)) {
    const subject = explicitRole(item), key = `${item.category}:${subject}`;
    if (!groups.has(key)) groups.set(key, { category: item.category, role: subject, text: new Set() });
    groups.get(key).text.add(item.evidence);
  }
  const inputs = [...groups.values()].map(item => ({ ...item, text: [...item.text].join(' ') }));
  if (!inputs.length) return [];
  const result = [];
  for (const key of ['bge', 'e5']) {
    if (!embedders.has(key)) embedders.set(key, loadHybridModel(key).catch(error => { embedders.delete(key); throw error; }));
    const engine = await embedders.get(key);
    const vectors = await embedHybrid(engine, key, inputs);
    inputs.forEach((item, i) => result.push({ ...item, model: models[key].id, version: modelVersion(key), vector: vectors[i] }));
  }
  return result;
}
parentPort.on('message', async ({ id, operation, text, role }) => {
  try {
    const result = operation === 'extract'
      ? { ...(await stagedSuggestions(text, role, undefined, 'contrast')), model: stagedModel, version: stagedVersion + ':contrast' }
      : await embeddings(text, role);
    parentPort.postMessage({ id, result });
  } catch {
    parentPort.postMessage({ id, failed: true });
  }
});
