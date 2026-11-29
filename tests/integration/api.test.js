import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import {app} from '../../src/app.js';
import {pool} from '../../src/db.js';

test('seeded API can serve discovery and stories',async()=>{
  const health=await request(app).get('/api/health');
  assert.equal(health.status,200);
  const users=await request(app).get('/api/demo/users');
  assert.equal(users.status,200);
  assert.equal(users.body.length,120);
  const viewer=users.body[20].id;
  const feed=await request(app).get('/api/discover').query({viewer,mode:'compatibility',limit:5});
  assert.equal(feed.status,200,JSON.stringify(feed.body));
  assert.ok(feed.body.total>0);
  assert.equal(feed.body.items.length,5);
  const next=await request(app).get('/api/discover').query({viewer,snapshot:feed.body.snapshotId,cursor:feed.body.nextCursor,limit:5});
  assert.equal(next.status,200,JSON.stringify(next.body));
  assert.ok(!feed.body.items.some(a=>next.body.items.some(b=>a.profile.id===b.profile.id)));
  const stories=await request(app).get('/api/stories').query({viewer});
  assert.equal(stories.status,200,JSON.stringify(stories.body));
  assert.ok(stories.body.some(s=>s.pairRelevance!==null));
});

test.after(async()=>pool.end());
