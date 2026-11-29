import { query } from './db.js';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { ruleSuggestions, topics } from './profile-understanding.js';
import { failure, scope, sections, textHash, transaction } from './onboarding-store.js';

let worker;
const requests = new Map();
function infer(operation, text, role) {
  if (!worker) {
    const current = new Worker(new URL('./onboarding-inference-worker.js', import.meta.url), { execArgv: [] });
    const close = () => {
      if (worker !== current) return;
      worker = null;
      for (const { reject } of requests.values()) reject(new Error('Local model worker stopped'));
      requests.clear();
    };
    current.on('error', close);
    current.on('exit', close);
    current.on('message', ({ id, result, failed }) => {
      const request = requests.get(id);
      if (!request) return;
      requests.delete(id);
      if (failed) request.reject(new Error('Local inference failed'));
      else request.resolve(result);
    });
    current.unref();
    worker = current;
  }
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    requests.set(id, { resolve, reject });
    try { worker.postMessage({ id, operation, text, role }); } catch (error) {
      requests.delete(id);
      reject(error);
    }
  });
}

let providers = {
  analyze: async (text, role, method) => method === 'qwen'
    ? infer('extract', text, role)
    : { suggestions: ruleSuggestions(text, role), model: 'explicit-phrase-rules', version: 'v1' },
  embed: (text, role) => infer('embed', text, role),
};
export function configureTestProviders(overrides) {
  if (process.env.NODE_ENV !== 'test') throw new Error('Test providers are restricted to tests');
  providers = { ...providers, ...overrides };
}

let queue = Promise.resolve(), pending = 0;
const workerId = randomUUID();
export async function enqueue(userId, section, revision, method) {
  if (pending >= 16) throw failure(503, 'The local analysis queue is full. You can continue manually and retry later.');
  const result = await transaction(userId, async client => {
    const { rows: [source] } = await client.query('SELECT * FROM user_text_profiles WHERE user_id=$1 AND text_category=$2', [userId, scope(section)]);
    if (!source || source.onboarding_revision !== revision) throw failure(409, 'Save the current description before analyzing it.');
    await client.query(`UPDATE onboarding_analysis_jobs SET status='failed',message='Previous analysis was interrupted. Retry when ready.',updated_at=now()
      WHERE source_text_id=$1 AND source_revision=$2 AND worker_id<>$3 AND status IN ('queued','running')`, [source.id, revision, workerId]);
    const { rows: [existing] } = await client.query(`SELECT id,status FROM onboarding_analysis_jobs
      WHERE source_text_id=$1 AND source_revision=$2 AND status IN ('queued','running')`, [source.id, revision]);
    if (existing) return { job: existing };
    const { rows: [job] } = await client.query(`INSERT INTO onboarding_analysis_jobs(source_text_id,source_revision,worker_id)
      VALUES($1,$2,$3) RETURNING id,status`, [source.id, revision, workerId]);
    return { job, source };
  });
  if (!result.source) return result.job;
  pending++;
  queue = queue.then(() => processJob(userId, section, result, method)).catch(() => {}).finally(() => { pending--; });
  return result.job;
}

async function processJob(userId, section, { job, source }, method) {
  const { rows: [started] } = await query(`UPDATE onboarding_analysis_jobs SET status='running',updated_at=now()
    WHERE id=$1 AND status='queued' RETURNING id`, [job.id]);
  if (!started) return;
  try {
    const role = sections[section].role;
    const result = await providers.analyze(source.content, role, method);
    if (!result || !Array.isArray(result.suggestions)) throw new Error('Malformed analysis');
    if (!result.suggestions.every(item => Object.hasOwn(topics, item.featureKey) && ['self','desired'].includes(item.role) &&
      ['yes','no','conditional'].includes(item.value) && ['ordinary','strong','required'].includes(item.strength) &&
      typeof item.evidence === 'string' && item.evidence.length > 0 && source.content.includes(item.evidence) &&
      (item.condition == null || typeof item.condition === 'string' && item.condition.length <= 1200))) throw new Error('Invalid suggestion');
    let embeddings = [], embeddingError = false;
    try { embeddings = await providers.embed(source.content, role); } catch { embeddingError = true; }
    await transaction(userId, async client => {
      const { rows: [current] } = await client.query('SELECT onboarding_revision FROM user_text_profiles WHERE id=$1 AND user_id=$2', [source.id, userId]);
      const { rows: [active] } = await client.query("SELECT id FROM onboarding_analysis_jobs WHERE id=$1 AND worker_id=$2 AND status='running'", [job.id, workerId]);
      if (!active) return;
      if (current?.onboarding_revision !== source.onboarding_revision) {
        await client.query("UPDATE onboarding_analysis_jobs SET status='stale',updated_at=now() WHERE id=$1", [job.id]);
        return;
      }
      const digest = textHash(source.content);
      for (const item of result.suggestions) {
        await client.query(`INSERT INTO extracted_profile_features
          (source_text_id,subject_role,feature_key,proposed_value,proposed_hard,evidence_text,
           extraction_model,extraction_version,source_text_hash,onboarding_revision,preference_strength,condition_text)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
        [source.id, item.role, item.featureKey, item.value, item.isExplicitHardRequirement === true, item.evidence,
          result.model, `${result.version}:${item.role}`, digest, source.onboarding_revision, item.strength, item.condition ?? null]);
      }
      for (const item of embeddings) {
        await client.query(`INSERT INTO user_embeddings
          (user_id,text_category,text_role,embedding_model,embedding_version,embedding,source_text_hash)
          VALUES($1,$2,$3,$4,$5,$6::vector,$7)
          ON CONFLICT(user_id,text_category,text_role,embedding_model,embedding_version) DO UPDATE
          SET embedding=EXCLUDED.embedding,source_text_hash=EXCLUDED.source_text_hash,updated_at=now()`,
        [userId, `${scope(section)}:${item.category}`, item.role, item.model, item.version, JSON.stringify(item.vector), digest]);
      }
      const message = embeddingError ? 'Suggestions are ready. Embeddings are unavailable. Retry analysis if needed.' :
        result.suggestions.length ? 'Suggestions are ready to review.' : 'No supported suggestions. You can add preferences manually.';
      await client.query("UPDATE onboarding_analysis_jobs SET status='ready',message=$2,updated_at=now() WHERE id=$1", [job.id, message]);
    });
  } catch {
    await query(`UPDATE onboarding_analysis_jobs SET status='failed',updated_at=now(),
      message='Analysis could not finish. Retry or add a preference manually.' WHERE id=$1 AND status='running'`, [job.id]);
  }
}
