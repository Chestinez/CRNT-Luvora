const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { Client } = require('pg');
const { developmentBaseline, discoveryUpgrade, chatUpgrade } = require('./luvora-migrations.cjs');

const project = path.resolve(__dirname, '..');
const sqlFiles = [
  '__tests__/sql/supabase-fixture.sql',
  ...developmentBaseline,
  '__tests__/sql/development-before-discovery.sql',
  ...discoveryUpgrade,
  '__tests__/sql/development-after-discovery.sql',
  '__tests__/sql/profile-learning.sql',
  '__tests__/sql/face-verification-override.sql',
  ...chatUpgrade,
  '__tests__/sql/chat-email.sql',
];

async function runSqlFiles(connectionString, database) {
  const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const { rows } = await client.query('SELECT current_database() AS name');
    if (rows[0].name !== database) throw new Error('Could not connect to the disposable database.');
    for (const file of sqlFiles) {
      try {
        await client.query(await readFile(path.join(project, file), 'utf8'));
      } catch (error) {
        throw new Error(`${file}: ${error.message}${error.where ? `\n${error.where}` : ''}`, {
          cause: error,
        });
      }
    }
    console.log('Development upgrade, Discovery, and chat email verification SQL passed.');
  } finally {
    await client.end();
  }
}

async function runIntegrationTests() {
  if (!process.env.TEST_DATABASE_URL) {
    throw new Error('Set TEST_DATABASE_URL in .env.test to a disposable PostgreSQL instance.');
  }

  const database = `luvora_test_${randomUUID().replaceAll('-', '')}`;
  const testUrl = new URL(process.env.TEST_DATABASE_URL);
  testUrl.pathname = `/${database}`;
  const admin = new Client({
    connectionString: process.env.TEST_DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${database}" TEMPLATE template0`);
    try {
      await runSqlFiles(testUrl.href, database);
      if (!process.argv.includes('--sql-only')) {
        execFileSync(
          process.execPath,
          [
            require.resolve('jest/bin/jest'),
            '--testPathPatterns=__tests__/integration',
            '--globalSetup=./configs/jest-integration-setup.js',
            '--runInBand',
            '--silent',
          ],
          { cwd: project, stdio: 'inherit', env: { ...process.env, DATABASE_URL: testUrl.href } },
        );
      }
    } finally {
      await admin.query(`DROP DATABASE "${database}"`);
    }
  } finally {
    await admin.end();
  }
}

runIntegrationTests().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
