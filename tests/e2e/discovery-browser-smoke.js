import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { vector } from '@electric-sql/pglite-pgvector';
import express from 'express';
import { installDiscovery } from '../../src/discovery/index.js';
import { seedDiscovery } from '../../scripts/discovery-seed.js';
import { dispatch } from '../discovery-dispatch.js';

const db = await PGlite.create({ extensions: { pgcrypto, vector } });
let browser;
try {
  const directory = process.env.DISCOVERY_ORIGINAL_MIGRATIONS ?? fileURLToPath(new URL('../../database/migrations/', import.meta.url));
  const migrations = (await readdir(directory)).filter(name => name.endsWith('.sql')).sort();
  for (const name of migrations) await db.exec(await readFile(join(directory, name), 'utf8'));
  if (!migrations.includes('005_discovery_v1.sql')) {
    await db.exec(await readFile(new URL('../../database/migrations/005_discovery_v1.sql', import.meta.url), 'utf8'));
  }
  process.env.NODE_ENV = 'test';
  process.env.LUVORA_DISCOVERY_LAB = '1';
  // Serialize browser requests against this single in-process PostgreSQL connection.
  const query = async (sql, params) => {
    const result = await db.query(sql, params);
    return { rows: result.rows, rowCount: /^\s*SELECT\b/i.test(sql) ? result.rows.length : result.affectedRows };
  };
  const pool = { query, async connect() { return { query, release() {} }; } };
  await seedDiscovery(pool);
  const app = express();
  app.use(express.json());
  installDiscovery(app, { express, pool });
  browser = await chromium.launch(process.env.DISCOVERY_CHROME ? { executablePath: process.env.DISCOVERY_CHROME } : {});
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  const origin = 'http://127.0.0.1:3191';
  const assets = new Map([
    ['/discovery-lab.html','text/html'], ['/discovery-lab.css','text/css'], ['/discovery-lab.js','text/javascript'],
  ]);
  let queue = Promise.resolve();
  await page.route(origin + '/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (assets.has(url.pathname)) {
      return route.fulfill({ contentType: assets.get(url.pathname),
        body: await readFile(new URL('../../public' + url.pathname, import.meta.url), 'utf8') });
    }
    if (!url.pathname.startsWith('/api/discovery/')) return route.fulfill({ status: 404 });
    // Results are optional. Serve the same generated artifact directly in this socket-free harness.
    if (url.pathname.endsWith('/lab/results')) {
      const body = await readFile(new URL('../../experiments/results/DISCOVERY_V1_RANKING.json', import.meta.url), 'utf8').catch(() => null);
      return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json',
        body: body ?? '{"error":"Run the discovery experiment to generate results."}' });
    }
    const headers = await request.allHeaders();
    const response = queue.then(() => dispatch(app, request.method(), url.pathname + url.search, {
      cookie: headers.cookie, body: request.postDataJSON(), headers,
    }));
    queue = response.catch(() => {});
    const { status, headers: output, value } = await response;
    await route.fulfill({ status, json: value, headers: output['set-cookie'] ? { 'set-cookie': [output['set-cookie']].flat()[0] } : {} });
  });
  await page.goto(origin + '/discovery-lab.html');
  await expect(page.getByRole('status')).toHaveText('Ready');
  await expect(page.locator('article')).toHaveCount(10);
  assert.ok(await page.locator('body').evaluate(body => body.scrollWidth <= 390));
  const story = page.locator('article').filter({ hasText: /relationship story/ }).first();
  const title = await story.locator('h3').innerText();
  await story.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(story.getByRole('button', { name: 'Unsave' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Ready');
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('Ready');
  const saved = page.locator('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  for (let i = 0; i < 5 && !(await saved.count()) && await page.getByRole('button', { name: 'Load more' }).isVisible(); i++) {
    await page.getByRole('button', { name: 'Load more' }).click();
    await expect(page.getByRole('status')).toHaveText('Ready');
  }
  await expect(saved.getByRole('button', { name: 'Unsave' })).toBeVisible();
  await saved.getByText('Why this appeared').click();
  await expect(saved.getByText(/Scores compare ranking signals/)).toBeVisible();
  const exposure = await query("SELECT count(*)::int AS n FROM discovery_events WHERE event_type='IMPRESSION'");
  assert.ok(exposure.rows[0].n > 0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByLabel('Personalise content').uncheck();
  await expect(page.locator('#measurements')).toContainText('P0');
  await expect(page.getByRole('status')).toHaveText('Ready');
  console.log('Chromium passed mobile and desktop smoke: cold feed, impression, save, reload, explanations and opt-out.');
} finally {
  await browser?.close();
  await db.close();
}
