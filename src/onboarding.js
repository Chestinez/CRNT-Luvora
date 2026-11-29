import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { query } from './db.js';
import { allProfiles } from './repositories/profiles.js';
import { eligibility } from './recommendations/eligibility.js';
import { scoreOnboarding } from './recommendations/onboarding-score.js';
import { confirmedEvidence, semanticEvidence } from './onboarding-evidence.js';
import { enqueue } from './onboarding-jobs.js';
import { sections, failure, transaction, invalidateSnapshots, saveDescription, getOnboarding, storeConfirmed } from './onboarding-store.js';
import { topics, roles, values, strengths } from './profile-understanding.js';

export const demoEnabled = () => process.env.NODE_ENV !== 'production' && process.env.LUVORA_ONBOARDING_DEMO === '1';
export const onboarding = Router();
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const cookie = 'luvora_onboarding';
const sessions = new Map();
const sessionLength = 2 * 60 * 60 * 1000;
const allowedSections = id => Object.hasOwn(sections, id);
const token = req => req.headers.cookie?.match(/(?:^|;\s*)luvora_onboarding=([0-9a-f]{64})(?:;|$)/u)?.[1];
const putCookie = (res, value, maxAge) => res.cookie(cookie, value, { httpOnly: true, sameSite: 'strict', path: '/api/onboarding', maxAge });

onboarding.use((_req, res, next) => demoEnabled() ? next() : res.status(404).json({ error: 'Onboarding demo is disabled.' }));
onboarding.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin) {
    const actual = `http://${req.headers.host}`;
    if (req.headers.origin !== actual) return res.status(403).json({ error: 'Invalid request origin.' });
  }
  next();
});
onboarding.get('/personas', async (_req, res) => {
  const { rows } = await query(`SELECT u.id,p.display_name AS name FROM users u JOIN profiles p ON p.user_id=u.id
    WHERE u.is_synthetic AND u.account_status='active' ORDER BY p.display_name LIMIT 50`);
  res.json(rows);
});
onboarding.post('/session', async (req, res) => {
  const { persona } = req.body ?? {};
  if (typeof persona !== 'string' || !uuid.test(persona)) throw failure(400, 'Choose a valid synthetic persona.');
  const { rows: [user] } = await query("SELECT id FROM users WHERE id=$1 AND is_synthetic AND account_status='active'", [persona]);
  if (!user) throw failure(404, 'Synthetic persona not found.');
  const now = Date.now();
  for (const [key, session] of sessions) if (session.expires <= now) sessions.delete(key);
  sessions.delete(token(req));
  const key = randomBytes(32).toString('hex');
  sessions.set(key, { userId: user.id, expires: now + sessionLength });
  putCookie(res, key, sessionLength);
  res.json({ id: user.id });
});
onboarding.use((req, _res, next) => {
  const key = token(req), session = sessions.get(key);
  if (!session || session.expires <= Date.now()) {
    sessions.delete(key);
    return next(failure(401, 'Choose a synthetic persona to continue.'));
  }
  req.owner = session.userId;
  next();
});
onboarding.delete('/session', (req, res) => {
  sessions.delete(token(req));
  putCookie(res, '', 0);
  res.status(204).end();
});
onboarding.get('/state', async (req, res) => {
  const data = await getOnboarding(req.owner);
  const { rows: [bounds] } = await query(`SELECT preferred_age_min,preferred_age_max,hard_age FROM partner_preferences WHERE user_id=$1`, [req.owner]);
  res.json({ ...data, owner: req.owner, bounds, topics: Object.entries(topics).map(([key, { label, category }]) => ({ key, label, category })) });
});
onboarding.put('/descriptions/:section', async (req, res) => {
  const { section } = req.params;
  const { text, revision } = req.body ?? {};
  if (!allowedSections(section) || typeof text !== 'string' || text.length > 1200 ||
      !(revision === null || typeof revision === 'string' && uuid.test(revision))) {
    throw failure(400, 'Choose a valid section and enter at most 1,200 characters.');
  }
  const row = await saveDescription(req.owner, section, text.trim(), revision);
  res.json(row ? { id: row.id, revision: row.onboarding_revision, content: row.content } : null);
});
onboarding.post('/descriptions/:section/analysis', async (req, res) => {
  const { section } = req.params;
  const { revision, method = 'rules' } = req.body ?? {};
  if (!allowedSections(section) || typeof revision !== 'string' || !uuid.test(revision) ||
    !['rules','qwen'].includes(method)) throw failure(400, 'Save a valid section and choose an analysis method.');
  res.status(202).json(await enqueue(req.owner, section, revision, method));
});
onboarding.get('/jobs/:id', async (req, res) => {
  if (!uuid.test(req.params.id)) throw failure(400, 'Invalid job.');
  const { rows: [row] } = await query(`SELECT j.id,j.status,j.message FROM onboarding_analysis_jobs j
    JOIN user_text_profiles t ON t.id=j.source_text_id WHERE j.id=$1 AND t.user_id=$2`, [req.params.id, req.owner]);
  if (!row) throw failure(404, 'Job not found.');
  res.json(row);
});

function preference(body) {
  if (!body || !Object.hasOwn(topics, body.featureKey) || !roles.includes(body.role) || !values.includes(body.value) ||
    !strengths.includes(body.strength) || !(body.condition == null || typeof body.condition === 'string' && body.condition.length <= 1200)) {
    throw failure(400, 'Choose a supported preference, role, and value.');
  }
  return { ...body, condition: body.value === 'conditional' ? body.condition?.trim() || null : null };
}
onboarding.patch('/suggestions/:id', async (req, res) => {
  if (!/^\d{1,18}$/u.test(req.params.id)) throw failure(400, 'Invalid suggestion.');
  const { action, value, role, strength, condition } = req.body ?? {};
  if (!['accepted','corrected','rejected','misunderstood'].includes(action)) throw failure(400, 'Choose a review action.');
  const reviewed = await transaction(req.owner, async client => {
    const { rows: [item] } = await client.query(`SELECT e.*,t.content,t.onboarding_revision AS current_revision
      FROM extracted_profile_features e JOIN user_text_profiles t ON t.id=e.source_text_id
      WHERE e.id=$1 AND t.user_id=$2`, [req.params.id, req.owner]);
    if (!item) throw failure(404, 'Suggestion not found.');
    if (!item.onboarding_revision || item.onboarding_revision !== item.current_revision || item.review_status !== 'pending') {
      throw failure(409, 'This suggestion is stale or already reviewed.');
    }
    const accept = action === 'accepted' || action === 'corrected';
    let confirmed = null;
    if (accept) {
      const edited = action === 'corrected';
      confirmed = await storeConfirmed(client, req.owner, preference({ featureKey: item.feature_key,
        role: edited ? role : item.subject_role, value: edited ? value : item.proposed_value,
        strength: edited ? strength : item.preference_strength === 'required' ? 'strong' : item.preference_strength,
        condition: edited ? condition : item.condition_text }),
      { id: item.source_text_id, onboarding_revision: item.current_revision, content: item.content });
    }
    await client.query(`UPDATE extracted_profile_features SET review_status=$2,corrected_value=$3,review_reason=$4,updated_at=now()
      WHERE id=$1`, [item.id, accept ? action : 'rejected', action === 'corrected' ? value : null, accept ? null : action]);
    return confirmed;
  });
  res.json({ confirmed: reviewed });
});
onboarding.put('/preferences', async (req, res) => {
  const item = preference(req.body);
  res.json(await transaction(req.owner, client => storeConfirmed(client, req.owner, item, null)));
});
onboarding.delete('/preferences/:role/:feature', async (req, res) => {
  const { role, feature } = req.params;
  if (!roles.includes(role) || !Object.hasOwn(topics, feature)) throw failure(400, 'Invalid preference.');
  await transaction(req.owner, async client => {
    await client.query('DELETE FROM onboarding_confirmed_features WHERE user_id=$1 AND role=$2 AND feature_key=$3', [req.owner, role, feature]);
    await invalidateSnapshots(client, req.owner);
  });
  res.status(204).end();
});
onboarding.patch('/bounds', async (req, res) => {
  const { min, max, hard } = req.body ?? {};
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 18 || max > 100 || min > max || typeof hard !== 'boolean') {
    throw failure(400, 'Enter an ordered adult age range between 18 and 100.');
  }
  await transaction(req.owner, async client => {
    await client.query(`INSERT INTO partner_preferences(user_id,preferred_age_min,preferred_age_max,hard_age)
      VALUES($1,$2,$3,$4) ON CONFLICT(user_id) DO UPDATE SET preferred_age_min=$2,preferred_age_max=$3,hard_age=$4,updated_at=now()`,
    [req.owner, min, max, hard]);
    await invalidateSnapshots(client, req.owner);
  });
  res.status(204).end();
});
onboarding.get('/preview', async (req, res) => {
  const model = req.query.model ?? 'none';
  if (!['none','bge','e5'].includes(model)) throw failure(400, 'Invalid preview model.');
  const [people, features, vectors] = await Promise.all([allProfiles(), confirmedEvidence(), semanticEvidence(model)]);
  const viewer = people.get(req.owner);
  if (!viewer) throw failure(404, 'Profile not found.');
  const pool = [...people.values()].filter(candidate => eligibility(viewer, candidate, {
    matchPolicy: process.env.MATCH_POLICY || 'limited_active_matches', matchCap: Number(process.env.MATCH_CAP || 3),
  }).eligible);
  const safeDirection = item => ({ score: item.score, coverage: item.coverage, details: [] });
  const ranked = pool.map(candidate => {
    const result = scoreOnboarding(viewer, candidate, features, vectors);
    return { id: candidate.id, name: candidate.displayName, reciprocal: result.reciprocal,
      coverage: result.coverage, baseline: result.baseline.preferenceAlignmentScore,
      usedAdditionalEvidence: result.usedAdditionalEvidence, forward: result.forward, reverse: safeDirection(result.reverse) };
  }).sort((a, b) => (b.reciprocal ?? -1) - (a.reciprocal ?? -1) || a.id.localeCompare(b.id));
  res.json({ model, confirmed: features.get(req.owner) ?? [], ranked });
});

onboarding.use((error, _req, res, _next) => {
  res.status(error.status ?? 500).json({ error: error.status ? error.message : 'Unable to save or load onboarding. Check the database connection and migrations.' });
});
