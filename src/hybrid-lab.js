import { Router } from 'express';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { loadHybridModel, embedHybrid, models } from '../experiments/hybrid-models.js';
import { extractHybrid } from '../experiments/hybrid-extract.js';
import { cards } from '../experiments/hybrid-dataset.js';
import { cosine } from './recommendations/semantic.js';

export const hybridLab = Router();
const resultsPath = fileURLToPath(new URL('../experiments/results/', import.meta.url));
hybridLab.get('/results', (_req, res) => {
  res.sendFile('HYBRID_V2.json', { root: resultsPath, cacheControl: false }, error => {
    if (error && !res.headersSent) res.status(error.status ?? 500).json({ error: 'Hybrid V2 results unavailable' });
  });
});

const validText = (text, max) => typeof text === 'string' && text.trim() && text.length <= max;
const allowedTopics = new Map(cards.map(({ topic, category }) => [topic, category]));
hybridLab.get('/topics', (_req, res) => res.json(cards.map(({ topic, category }) => ({ topic, category }))));
let running = false;
async function localJob(res, work) {
  if (running) return res.status(409).json({ error: 'A local model request is already running.' });
  running = true;
  try {
    res.json(await work());
  } catch (error) {
    console.error(error);
    res.status(503).json({ error: 'Local inference unavailable. Check the server log and model installation.' });
  } finally {
    running = false;
  }
}

hybridLab.post('/extract', async (req, res) => {
  const { text, topic, role } = req.body ?? {};
  const category = allowedTopics.get(topic);
  if (!validText(text, 600) || !category ||
    !['self', 'desired'].includes(role)) return res.status(400).json({ error: 'Choose a supported topic, a role and up to 600 characters.' });
  return localJob(res, async () => {
    const model = await loadHybridModel('qwen');
    try {
      const [result] = await extractHybrid(model, [{ id: 'preview', text: text.trim(), topic: topic.trim(), category, role }]);
      return { ...result, expectedRole: role, loadMs: model.loadMs };
    } finally {
      await model.close();
    }
  });
});

hybridLab.post('/compare', async (req, res) => {
  const { desired, candidates } = req.body ?? {};
  if (!validText(desired, 600) || !Array.isArray(candidates) || candidates.length < 2 ||
    candidates.length > 6 || !candidates.every(text => validText(text, 600))) {
    return res.status(400).json({ error: 'Enter a desired description and two to six candidate descriptions.' });
  }
  return localJob(res, async () => {
    const rows = [];
    for (const key of ['mini', 'bge', 'e5']) {
      const model = await loadHybridModel(key);
      try {
        const start = performance.now();
        const [query, ...vectors] = await embedHybrid(model, key, [{ role: 'desired', text: desired.trim() },
          ...candidates.map(text => ({ role: 'self', text: text.trim() }))]);
        rows.push({ model: models[key].id, ms: performance.now() - start,
          ranked: vectors.map((vector, index) => ({ candidate: index + 1, cosine: cosine(query, vector) }))
            .sort((a, b) => b.cosine - a.cosine || a.candidate - b.candidate) });
      } finally {
        await model.close();
      }
    }
    return rows;
  });
});
