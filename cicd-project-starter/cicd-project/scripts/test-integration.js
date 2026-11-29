const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { Client } = require('pg');

const project = path.resolve(__dirname, '..');
const sqlFiles = [
  '__tests__/sql/supabase-fixture.sql',
  'db_Schema_Change_log/01_StartupSchema/Luvora_Supabase_Fresh_Database.sql',
  'db_Schema_Change_log/03_profile_actions_table/001_profile_browse_actions.sql',
  'db_Schema_Change_log/04_connections/001_connections.sql',
  'db_Schema_Change_log/05_personality/001_personality_assessments.sql',
  'db_Schema_Change_log/05_compatibility/001_structured_compatibility.sql',
  'db_Schema_Change_log/05_compatibility/002_compatibility_filters.sql',
  'db_Schema_Change_log/05_compatibility/003_compatibility_explanations.sql',
  'db_Schema_Change_log/06_profile_learning/001_profile_learning.sql',
  'db_Schema_Change_log/06_profile_learning/002_profile_learning_ranking.sql',
  'db_Schema_Change_log/06_compatibility/001_compatibility_assessments.sql',
  'db_Schema_Change_log/06_compatibility/002_compatibility_candidates.sql',
  'db_Schema_Change_log/06_compatibility/003_profile_onboarding_completion.sql',
  'db_Schema_Change_log/07_profile_setup/001_interest_catalog.sql',
  '__tests__/sql/profile-learning.sql',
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
    console.log('Profile learning SQL assertions passed.');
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
