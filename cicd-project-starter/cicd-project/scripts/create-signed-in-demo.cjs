const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { Client } = require('pg');
const { developmentBaseline, discoveryUpgrade } = require('./luvora-migrations.cjs');
const fixtures = require('./signed-in-demo-roster.cjs');
const { dimensions, questions } = require('../src/public/personality/personality-data');
const privacyRoute = '/api/auth/privacy';

function localUrl(value, name, protocols) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Set ${name} to your local demo stack URL.`);
  }
  if (!protocols.includes(url.protocol) || !['127.0.0.1', 'localhost'].includes(url.hostname)) {
    throw new Error(`${name} must use 127.0.0.1 or localhost.`);
  }
  return url;
}

async function prepareSchema(db) {
  const {
    rows: [schema],
  } = await db.query(
    `SELECT to_regclass('public.profiles') IS NOT NULL AS installed,
            to_regclass('public.profile_learning_evidence') IS NOT NULL
            AND to_regprocedure('public.profile_onboarding_ready(uuid,text,date,text)') IS NOT NULL AS ready`,
  );
  if (schema.installed && !schema.ready) {
    throw new Error(
      'Apply the Discovery upgrade guide first or start with a fresh local Supabase project.',
    );
  }
  const refreshFrom = discoveryUpgrade.indexOf(
    'db_Schema_Change_log/07_profile_setup/001_interest_catalog.sql',
  );
  const files = schema.installed
    ? discoveryUpgrade.slice(refreshFrom)
    : [...developmentBaseline, ...discoveryUpgrade];
  for (const file of files) {
    try {
      await db.query(await readFile(path.resolve(__dirname, '..', file), 'utf8'));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`, { cause: error });
    }
  }
  await db.query("NOTIFY pgrst, 'reload schema'");
}

function requests(origin, cookie) {
  return async (route, { method = 'GET', json, photo, statuses = [200] } = {}) => {
    const headers = { 'X-Luvora-Request': '1' };
    if (cookie) headers.Cookie = cookie;
    if (photo) headers['Content-Type'] = 'image/png';
    if (json) headers['Content-Type'] = 'application/json';
    const response = await fetch(origin + route, {
      headers,
      method,
      body: photo || (json && JSON.stringify(json)),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    const data = response.status === 204 ? null : await response.json();
    if (!statuses.includes(response.status)) {
      throw new Error(`${method} ${route}: ${response.status} ${data?.error || ''}`);
    }
    return { data, response };
  };
}

async function signIn(origin, fixture, password, allowSignup) {
  const guest = requests(origin);
  const credentials = { email: fixture.email, password };
  let result = await guest('/api/auth/login', {
    method: 'POST',
    json: credentials,
    statuses: [200, 401],
  });
  if (result.response.status === 401) {
    if (!allowSignup) {
      throw new Error(
        `Could not sign in as ${fixture.email}. Create and confirm that test user with the seed password first.`,
      );
    }
    await guest('/api/auth/signup', {
      method: 'POST',
      statuses: [201],
      json: {
        ...credentials,
        confirmPassword: password,
        displayName: fixture.name,
        dateOfBirth: fixture.birthday,
      },
    });
    result = await guest('/api/auth/login', { method: 'POST', json: credentials });
  }
  const cookie = result.response.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(
    cookie && !result.data.mfaRequired,
    `Could not start the demo session for ${fixture.name}.`,
  );
  const send = requests(origin, cookie);
  const { data } = await send('/api/auth/me');
  assert.equal(data.user.email, fixture.email);
  return { send, id: data.user.id };
}

async function assessment(send, route, payload) {
  const { data } = await send(route);
  const existing =
    data.assessment ?? (await send(route, { method: 'POST', statuses: [201] })).data.assessment;
  return (
    await send(route, {
      method: 'PUT',
      json: { ...payload, revision: existing.revision },
    })
  ).data.assessment;
}

async function loadPortraits() {
  const directory = process.env.LUVORA_DEMO_PORTRAITS_DIR;
  if (!directory) return new Map();
  const portraits = await Promise.all(
    fixtures.map(async ({ image }) => [image, await readFile(path.resolve(directory, image))]),
  );
  return new Map(portraits);
}

async function setupProfile(send, fixture, portrait) {
  const setup = '/api/profile-setup/me';
  const { data } = await send(setup);
  await send(`${setup}/basics`, {
    method: 'PATCH',
    json: {
      display_name: fixture.name,
      birthday: fixture.birthday,
      gender: fixture.gender,
      pronouns: fixture.pronouns,
      bio: fixture.bio,
      region_code: 'SG',
      relationship_goal: fixture.relationshipGoal ?? 'long-term',
      interests: fixture.interests,
      revision: data.profile.revision,
    },
  });
  const photos = `${setup}/photos/primary`;
  if (!(await send(photos)).data.photo) {
    await send(photos, {
      method: 'POST',
      statuses: [200, 201],
      photo: portrait,
    });
  }
  const signedPhoto = (await send(photos)).data.photo;
  assert.ok(signedPhoto?.url, `Primary photo is missing for ${fixture.name}.`);
  const image = await fetch(signedPhoto.url, { signal: AbortSignal.timeout(10000) });
  assert.ok(image.ok && image.headers.get('content-type')?.startsWith('image/'));
  await image.arrayBuffer();

  const { data: bank } = await send('/api/compatibility/questions');
  assert.equal(bank.questions.length, 15, 'The demo roster expects 15 compatibility questions.');
  const answers = Object.fromEntries(
    bank.questions.map(({ id }) => {
      const selection = fixture.answers[id];
      assert.ok(selection?.length, `The demo roster does not have an answer for ${id}.`);
      return [id, selection];
    }),
  );
  const compatibility = await assessment(send, '/api/compatibility/assessment', {
    action: 'complete',
    answers,
    partnerPreferences: fixture.partnerPreferences ?? {},
    skippedQuestionIds: [],
  });
  assert.ok(compatibility.core_completed_at);
  if (fixture.mbti) {
    const letters = new Set(fixture.mbti);
    const scores = new Map(
      dimensions.map(({ key, positive }) => [key, letters.has(positive) ? 2 : -2]),
    );
    const personality = await assessment(send, '/api/personality/assessment', {
      action: 'publish',
      answers: Object.fromEntries(
        questions.map(({ id, dimension, direction }) => [id, direction * scores.get(dimension)]),
      ),
    });
    assert.equal(personality.result.type, fixture.mbti);
    assert.equal(personality.published, true);
  }
  const { data: current } = await send(setup);
  assert.equal(current.profile.onboarding_complete, true);
}

async function enableDiscovery(send) {
  const { data } = await send(privacyRoute, { method: 'POST', json: { discoverable: true } });
  assert.equal(data.discoverable, true);
}

async function updateExistingAccounts(origin, password, visibilityOnly) {
  const members = [];
  // Validate the full roster before making any profile changes.
  for (const fixture of fixtures) {
    const member = await signIn(origin, fixture, password, false);
    members.push({ ...member, fixture });
  }
  if (visibilityOnly) {
    for (const member of members) {
      const { data } = await member.send(privacyRoute);
      assert.equal(
        data.onboardingComplete,
        true,
        `${member.fixture.email} must finish profile setup first.`,
      );
      member.discoverable = data.discoverable;
    }
    for (const { send, fixture, discoverable } of members) {
      if (!discoverable) await enableDiscovery(send);
      console.log(`${fixture.email}: Discovery visibility is on.`);
    }
    return;
  }
  const portraits = await loadPortraits();
  for (const { send, fixture } of members) {
    if (
      !portraits.has(fixture.image) &&
      !(await send('/api/profile-setup/me/photos/primary')).data.photo
    ) {
      throw new Error(
        `Upload a primary photo for ${fixture.email} or set LUVORA_DEMO_PORTRAITS_DIR.`,
      );
    }
  }
  for (const { send, fixture } of members) {
    await setupProfile(send, fixture, portraits.get(fixture.image));
    console.log(`${fixture.email} is ready. Verified sign-in, photo, and profile setup.`);
  }
}

async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('The demo script is for local development.');
  const visibilityOnly = process.argv.includes('--visibility-only');
  const existing = visibilityOnly || process.argv.includes('--existing-users');
  const defaultOrigin = existing ? 'http://localhost:3000' : 'http://127.0.0.1:3020';
  const appOrigin = localUrl(process.env.APP_ORIGIN || defaultOrigin, 'APP_ORIGIN', ['http:']);
  const password = process.env.LUVORA_DEMO_PASSWORD;
  if (!password) throw new Error('Set LUVORA_DEMO_PASSWORD for the demo accounts.');
  if (existing) {
    await updateExistingAccounts(appOrigin.origin, password, visibilityOnly);
    return;
  }

  if (!appOrigin.port) throw new Error('APP_ORIGIN needs a dedicated demo port, such as 3020.');
  const portraits = await loadPortraits();
  if (!portraits.size)
    throw new Error('Set LUVORA_DEMO_PORTRAITS_DIR to the six local demo portraits.');
  const database = localUrl(process.env.DATABASE_URL, 'DATABASE_URL', ['postgresql:', 'postgres:']);
  localUrl(process.env.SUPABASE_URL, 'SUPABASE_URL', ['http:', 'https:']);
  process.env.APP_ORIGIN = appOrigin.origin;
  const db = new Client({ connectionString: database.href, connectionTimeoutMillis: 5000 });
  const pool = require('../src/db/pool');
  let server;
  let keepServing = false;
  try {
    await db.connect();
    await prepareSchema(db);
    const app = require('../src/app');
    server = app.listen(Number(appOrigin.port), '127.0.0.1');
    await once(server, 'listening');
    const members = [];
    for (const fixture of fixtures) {
      const member = await signIn(appOrigin.origin, fixture, password, true);
      await setupProfile(member.send, fixture, portraits.get(fixture.image));
      await enableDiscovery(member.send);
      // An approved fixture exercises Discovery eligibility on this local stack.
      await db.query(
        `INSERT INTO public.face_verifications (user_id, storage_path, status, provider, reviewed_at)
         SELECT $1::uuid, $1::text || '/local-demo-placeholder', 'approved', 'luvora_local_demo', now()
         WHERE NOT EXISTS (SELECT 1 FROM public.face_verifications
                           WHERE user_id = $1::uuid AND provider = 'luvora_local_demo')`,
        [member.id],
      );
      members.push({ ...member, fixture });
    }
    for (const member of members) {
      const { data: ranked } = await member.send('/api/discovery/profiles/compatibility');
      const { data: recommendations } = await member.send('/api/compatibility/recommendations');
      const scores = new Set();
      for (const target of members) {
        if (target.id === member.id) continue;
        const match = ranked.profiles.find(({ user_id }) => user_id === target.id);
        assert.ok(
          match,
          `${target.fixture.name} was missing from ${member.fixture.name}'s Discovery.`,
        );
        assert.equal(match.mbti_type, target.fixture.mbti ?? null);
        const scored = recommendations.find(({ user_id }) => user_id === target.id);
        assert.ok(scored, `${target.fixture.name} was missing from questionnaire recommendations.`);
        scores.add(scored.compatibility.score);
      }
      assert.ok(scores.size > 1, 'The seed roster should produce distinct questionnaire scores.');
      console.log(`${member.fixture.email} is ready. Verified sign-in, photo, and Discovery.`);
    }
    keepServing = process.argv.includes('--serve');
    if (keepServing) console.log(`Open ${appOrigin.origin}/login and use LUVORA_DEMO_PASSWORD.`);
  } finally {
    await db.end();
    if (!keepServing) {
      server?.close();
      await pool.end();
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
