import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { problem, uuid } from './service.js';

export function createDiscoveryRouter({ express, repository, service, personas, resultsPath }) {
  const router = express.Router();
  const secret = randomBytes(32);
  const signature = (value) => createHmac('sha256', secret).update(value).digest('hex');
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/personas', (_req, res) => res.json(personas));
  router.post('/session', async (req, res) => {
    if (req.get('sec-fetch-site') === 'cross-site') throw problem(403, 'Cross-site requests are unavailable.');
    const id = personas.find(persona => persona.key === req.body?.persona)?.id;
    if (!id || !await repository.syntheticViewer(id)) throw problem(404, 'Synthetic viewer unavailable. Seed the discovery lab first.');
    const value = id + '.' + (Date.now() + 7_200_000);
    res.cookie('luvora_discovery', value + '.' + signature(value),
      { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: 7_200_000, path: '/api/discovery' });
    res.json({ selected: req.body.persona });
  });
  router.use(async (req, _res, next) => {
    if (req.get('sec-fetch-site') === 'cross-site') throw problem(403, 'Cross-site requests are unavailable.');
    const cookie = req.headers.cookie?.split(/;\s*/).find(value => value.startsWith('luvora_discovery='))?.slice(17);
    const [id, expiry, proof] = cookie?.split('.') ?? [];
    if (!id || !uuid.test(id) || !/^\d{13}$/.test(expiry) || Number(expiry) < Date.now() ||
      !/^[\da-f]{64}$/.test(proof) ||
      !timingSafeEqual(Buffer.from(proof), Buffer.from(signature(id + '.' + expiry))) ||
      !await repository.syntheticViewer(id)) throw problem(401, 'Select a synthetic viewer first.');
    req.discoveryViewer = id;
    next();
  });
  router.get('/feed', async (req, res) => res.json(await service.feed(req.discoveryViewer,
    { ...req.query, comparison: req.query.comparison === '1' })));
  router.post('/interactions', async (req, res) => {
    const result = await service.event(req.discoveryViewer, req.body);
    res.status(result.recorded ? 201 : 200).json(result);
  });
  router.get('/interests', async (req, res) => res.json(await service.interests(req.discoveryViewer)));
  router.patch('/interests', async (req, res) => {
    if (typeof req.body?.enabled !== 'boolean' || Object.keys(req.body).length !== 1) throw problem(400, 'Provide an enabled boolean.');
    res.json(await service.update(req.discoveryViewer, { enabled: req.body.enabled }));
  });
  router.post('/interests/reset', async (req, res) => res.json(await service.update(req.discoveryViewer, { reset: true })));
  router.get('/lab/results', (_req, res, next) => {
    if (!resultsPath) return res.status(404).json({ error: 'Run the discovery experiment to generate results.' });
    res.sendFile(resultsPath, error => {
      if (error && !res.headersSent) next(problem(404, 'Run the discovery experiment to generate results.'));
    });
  });
  router.use((_req, res) => res.status(404).json({ error: 'Unknown discovery endpoint.' }));
  router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status ?? 503;
    res.status(status).json({ error: error.status ? error.message : 'Discovery storage is temporarily unavailable.' });
  });
  return router;
}
