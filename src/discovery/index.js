import { fileURLToPath } from 'node:url';
import { models, modelVersion } from '../../experiments/hybrid-models.js';
import { createDiscoveryRepository } from './repository.js';
import { createDiscoveryService } from './service.js';
import { createDiscoveryRouter } from './routes.js';
import { personas } from './fixtures.js';

export const embeddingSpec = { model: models.bge.id, version: modelVersion('bge') + ':document-v1' };
export const discoveryEnabled = () => process.env.NODE_ENV !== 'production' && process.env.LUVORA_DISCOVERY_LAB === '1';

export function installDiscovery(app, { express, pool }) {
  app.get('/discovery-lab.html', (_req, res, next) => {
    if (!discoveryEnabled()) return res.sendStatus(404);
    next();
  });
  if (discoveryEnabled()) {
    const repository = createDiscoveryRepository(pool, embeddingSpec);
    app.use('/api/discovery', createDiscoveryRouter({ express, repository, service: createDiscoveryService(repository),
      personas, resultsPath: fileURLToPath(new URL('../../experiments/results/DISCOVERY_V1_RANKING.json', import.meta.url)) }));
  }
}
