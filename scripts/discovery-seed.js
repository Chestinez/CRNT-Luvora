import { pathToFileURL } from 'node:url';
import { fixtureId, fixturePosts, personas } from '../src/discovery/fixtures.js';

export async function seedDiscovery(pool) {
  if (process.env.NODE_ENV === 'production' || process.env.LUVORA_DISCOVERY_LAB !== '1') {
    throw new Error('Enable LUVORA_DISCOVERY_LAB=1 in a local or test environment.');
  }
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    for (const { id } of personas) {
      await db.query('INSERT INTO users(id,email) VALUES($1,$2) ON CONFLICT DO NOTHING', [id, 'discovery-viewer-' + id + '@luvora.example']);
      await db.query(`INSERT INTO profiles(user_id,display_name,birth_date,gender_identity,region_code,relationship_goal,is_discoverable)
        VALUES($1,'Discovery demo viewer','1998-01-01','nonbinary','SG','long-term',false) ON CONFLICT DO NOTHING`, [id]);
      await db.query("INSERT INTO partner_preferences(user_id,preferred_age_min) VALUES($1,23) ON CONFLICT DO NOTHING", [id]);
    }
    for (let i = 0; i < 6; i++) {
      await db.query('INSERT INTO users(id,email) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [fixtureId(20 + i), 'discovery-author-' + i + '@luvora.example']);
      await db.query(`INSERT INTO profiles(user_id,display_name,birth_date,gender_identity,region_code,relationship_goal,is_discoverable)
        VALUES($1,$2,'1998-01-01','nonbinary','SG','long-term',false) ON CONFLICT DO NOTHING`,
        [fixtureId(20 + i), ['Ari','Bo','Cam','Dev','Eli','Fin'][i] + ' · fictional']);
    }
    for (let i = 0; i < 5; i++) {
      await db.query(`INSERT INTO relationship_pairs(id,user_low_id,user_high_id,relationship_status)
        VALUES($1,$2,$3,'confirmed') ON CONFLICT DO NOTHING`, [fixtureId(50 + i), fixtureId(20 + i), fixtureId(25)]);
    }
    const now = Date.now();
    for (const [index, post] of fixturePosts(now).entries()) {
      const isStory = post.postType === 'relationship_story';
      const author = Number(post.authorId.slice(-2));
      await db.query(`INSERT INTO posts(id,author_id,relationship_pair_id,post_type,title,body,visibility,publication_status,published_at)
        VALUES($1,$2,$3,$4,$5,$6,'public','published',$7) ON CONFLICT DO NOTHING`,
        [post.id, post.authorId, isStory ? fixtureId(50 + author - 20) : null, isStory ? 'relationship' : post.postType,
          post.title, post.body, post.publishedAt]);
      for (const topic of post.topics) {
        await db.query('INSERT INTO post_topics VALUES($1,$2) ON CONFLICT DO NOTHING', [post.id, topic]);
        for (const [personaIndex, wanted] of [['gaming','quality_time'], ['outdoors','travel'],
          ['communication'], ['cooking','communication']].entries()) {
          if (post.split === 'development' && wanted.includes(topic)) {
            await db.query(`INSERT INTO discovery_events(viewer_id,event_id,post_id,event_type,occurred_at)
              SELECT $1,$2,$3,$4,$5 WHERE NOT EXISTS (
                SELECT 1 FROM discovery_settings WHERE viewer_id=$1 AND reset_through>0)
              ON CONFLICT DO NOTHING`, [personas[personaIndex].id, fixtureId(1000 + index), post.id,
              index % 2 ? 'SAVE' : 'LIKE', new Date(now - (index % 4) * 86_400_000)]);
          }
        }
      }
      if (isStory) for (const id of [post.authorId, fixtureId(25)]) {
        await db.query("INSERT INTO post_participant_approvals VALUES($1,$2,'approved') ON CONFLICT DO NOTHING", [post.id, id]);
      }
    }
    await db.query('COMMIT');
    console.log('Seeded 48 fictional posts and five Discovery personas.');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { pool } = await import('../src/db.js');
  try { await seedDiscovery(pool); }
  finally { await pool.end(); }
}
