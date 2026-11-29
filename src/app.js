import express from 'express';
import { fileURLToPath } from 'node:url';
import { readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pool, query } from './db.js';
import { allProfiles } from './repositories/profiles.js';
import { bioLabEnabled } from './repositories/profile-bio.js';
import { createSnapshot, pageSnapshot, publicProfile } from './recommendations/feed.js';
import { learnTrait } from './recommendations/learning.js';
import { scoreStory } from './recommendations/stories.js';
import { hybridLab } from './hybrid-lab.js';
import { onboarding } from './onboarding.js';
import { installDiscovery } from './discovery/index.js';

export const app = express();
app.use(express.json({ limit: '20kb' }));
installDiscovery(app, { express, pool });
app.use('/api/onboarding', onboarding);
app.use('/api/lab/hybrid', hybridLab);
app.use(express.static(join(dirname(fileURLToPath(import.meta.url)), '../public')));
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const viewer = (req) => req.query.viewer || req.body.viewerId;
const experimentResults = fileURLToPath(new URL('../experiments/results/', import.meta.url));
const runIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
app.get('/api/lab/weight-study', (_req, res) => {
  res.sendFile('WEIGHT_STUDY.json', { root: experimentResults, cacheControl: false }, error => {
    if (error && !res.headersSent) res.status(error.status ?? 500).json({ error: 'Weight study unavailable' });
  });
});

app.get('/api/lab/runs', route(async (_req, res) => {
  const files = await readdir(experimentResults).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  res.json(files.filter(file => file.endsWith('.json') && runIdPattern.test(file.slice(0, -5)))
    .map(file => file.slice(0, -5)));
}));
app.get('/api/lab/runs/:id', (req, res) => {
  const { id } = req.params;
  if (id !== 'latest' && !runIdPattern.test(id)) return res.status(404).json({ error: 'Unknown run' });
  res.sendFile(`${id}.json`, { root: experimentResults, cacheControl: false }, error => {
    if (error && !res.headersSent) res.status(error.status ?? 500).json({ error: 'Run unavailable' });
  });
});

app.get(
  '/api/health',
  route(async (_req, res) => {
    await query('SELECT 1');
    res.json({ ok: true });
  }),
);
app.get(
  '/api/demo/users',
  route(async (_req, res) => {
    const people = await allProfiles();
    res.json(
      [...people.values()].map((p) => ({
        id: p.id,
        name: p.displayName,
        gender: p.genderIdentity,
      })),
    );
  }),
);
app.get(
  '/api/profiles/:id',
  route(async (req, res) => {
    const p = (await allProfiles()).get(req.params.id);
    if (!p) return res.status(404).json({ error: 'Unknown profile' });
    res.json({
      ...publicProfile(p),
      preferences: p.preferences,
      desiredTraits: p.desiredTraits,
      allowPersonalization: p.allowPersonalization,
    });
  }),
);
app.get(
  '/api/discover',
  route(async (req, res) => {
    const id = viewer(req),
      mode = req.query.mode || 'compatibility';
    if (!id) return res.status(400).json({ error: 'viewer required' });
    if (!['compatibility', 'for-you'].includes(mode))
      return res.status(400).json({ error: 'Unknown mode' });
    let offset = 0;
    if (req.query.cursor) {
      const decoded = Buffer.from(String(req.query.cursor), 'base64url').toString();
      if (!/^\d+$/.test(decoded)) return res.status(400).json({ error: 'Invalid cursor' });
      offset = Number(decoded);
    }
    const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 12));
    const snap = req.query.snapshot ? { id: req.query.snapshot } : await createSnapshot(id, mode);
    res.json({ ...(await pageSnapshot(id, snap.id, offset, limit)), rejected: snap.rejected });
  }),
);
app.post(
  '/api/interactions',
  route(async (req, res) => {
    const { viewerId, targetUserId, eventType, idempotencyKey } = req.body;
    if (
      !viewerId ||
      !targetUserId ||
      !idempotencyKey ||
      ![
        'profile_opened',
        'profile_saved',
        'profile_dismissed',
        'not_my_type',
        'connection_requested',
      ].includes(eventType)
    )
      return res.status(400).json({ error: 'Invalid interaction' });
    const people = await allProfiles(),
      target = people.get(targetUserId);
    if (!people.has(viewerId) || !target || viewerId === targetUserId)
      return res.status(400).json({ error: 'Invalid people' });
    const viewerProfile = people.get(viewerId);
    const intentional = ['profile_saved', 'connection_requested'].includes(eventType);
    const captureBio = intentional && bioLabEnabled() && viewerProfile.isSynthetic &&
      viewerProfile.allowPersonalization && target.isSynthetic;
    const bioColumn = captureBio ? ',target_bio_hash' : '';
    const bioValue = captureBio
      ? ",(SELECT encode(digest(bio,'sha256'),'hex') FROM profiles WHERE user_id=$2 AND btrim(bio)<>'')"
      : '';
    const inserted = await query(
      `INSERT INTO interaction_events(viewer_id,target_user_id,event_type,event_context,idempotency_key${bioColumn})
    VALUES($1,$2,$3,'romantic',$4${bioValue}) ON CONFLICT(viewer_id,idempotency_key) DO NOTHING RETURNING id`,
      [viewerId, targetUserId, eventType, idempotencyKey],
    );
    if (inserted.rowCount && intentional) {
      const history = await query(
        `SELECT e.event_type,e.created_at,t.trait_key,t.score FROM interaction_events e
      JOIN user_traits t ON t.user_id=e.target_user_id WHERE e.viewer_id=$1 AND e.event_context='romantic'`,
        [viewerId],
      );
      for (const key of ['sociability', 'communication', 'planning']) {
        const events = history.rows
          .filter((r) => r.trait_key === key)
          .map((r) => ({
            eventType: r.event_type,
            context: 'romantic',
            createdAt: r.created_at,
            traits: { [key]: Number(r.score) },
          }));
        const learned = learnTrait(events, key);
        await query(
          `INSERT INTO learned_preference_features(user_id,model_context,feature_key,long_term_value,evidence_count)
        VALUES($1,'romantic',$2,$3,$4) ON CONFLICT(user_id,model_context,feature_key)
        DO UPDATE SET long_term_value=$3,evidence_count=$4,updated_at=now()`,
          [viewerId, key, learned.value, learned.evidenceCount],
        );
      }
    }
    res.status(inserted.rowCount ? 201 : 200).json({ recorded: Boolean(inserted.rowCount) });
  }),
);
app.get(
  '/api/learning/:viewerId',
  route(async (req, res) => {
    const { rows } = await query(
      "SELECT feature_key,long_term_value,evidence_count FROM learned_preference_features WHERE user_id=$1 AND model_context='romantic' ORDER BY feature_key",
      [req.params.viewerId],
    );
    res.json(rows);
  }),
);
app.delete(
  '/api/learning/:viewerId',
  route(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "DELETE FROM interaction_events WHERE viewer_id=$1 AND event_context='romantic'",
        [req.params.viewerId],
      );
      await client.query(
        "DELETE FROM learned_preference_features WHERE user_id=$1 AND model_context='romantic'",
        [req.params.viewerId],
      );
      await client.query(
        "DELETE FROM ranking_snapshots WHERE viewer_id=$1 AND mode='for-you' AND (scores->0) ? 'bioLearning'",
        [req.params.viewerId],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    res.json({ reset: true });
  }),
);
app.get(
  '/api/stories',
  route(async (req, res) => {
    const { rows } =
      await query(`SELECT p.id,p.title,p.body,p.post_type,p.published_at,pr.display_name AS author,
    pair.user_low_id,pair.user_high_id,
    ARRAY(SELECT topic_key FROM post_topics WHERE post_id=p.id) AS topics
    FROM posts p JOIN profiles pr ON pr.user_id=p.author_id
    LEFT JOIN relationship_pairs pair ON pair.id=p.relationship_pair_id
    WHERE p.publication_status='published' AND p.visibility='public'
    AND (p.relationship_pair_id IS NULL OR (pair.relationship_status='confirmed' AND
      (SELECT count(*) FROM post_participant_approvals a WHERE a.post_id=p.id AND a.approval_status='approved'
      AND a.user_id IN (pair.user_low_id,pair.user_high_id))=2))
    ORDER BY p.published_at DESC LIMIT 30`);
    const people = await allProfiles(),
      viewer = people.get(req.query.viewer);
    const stories = rows.map((r) => {
      const pair =
        r.user_low_id && people.get(r.user_low_id) && people.get(r.user_high_id) && viewer
          ? scoreStory(viewer, people.get(r.user_low_id), people.get(r.user_high_id), r.topics)
          : null;
      return {
        id: r.id,
        title: r.title,
        body: r.body,
        postType: r.post_type,
        publishedAt: r.published_at,
        author: r.author,
        topics: r.topics,
        pairRelevance: pair?.score ?? null,
        pairComponents: pair?.components ?? null,
      };
    });
    stories.sort(
      (a, b) =>
        (b.pairRelevance ?? -1) - (a.pairRelevance ?? -1) ||
        new Date(b.publishedAt) - new Date(a.publishedAt),
    );
    res.json(stories);
  }),
);
app.use((error, req, res, next) => {
  const isOnboarding = req.path.startsWith('/api/onboarding');
  if (!isOnboarding) console.error(error);
  res.status(error.status || 500).json({ error: isOnboarding ? 'Invalid onboarding request.' : error.status ? error.message : 'Internal error' });
});
