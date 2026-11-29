import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
const mode = process.argv[2];
const args = process.argv.slice(3);
const port = process.env.E2E_PORT ?? (mode === 'real' ? '3198' : '3197');
const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? '0',
  E2E_REAL: mode === 'real' ? '1' : '0', E2E_PORT: port, E2E_EXTERNAL: '1' };
const server = spawn(process.execPath, ['tests/e2e/server.js'], { stdio: 'inherit', env, windowsHide: true });
const stop = () => server.kill();
process.once('exit', stop);
try {
  const deadline = Date.now() + 90_000;
  while (true) {
    if (server.exitCode != null || Date.now() >= deadline) throw new Error('Isolated test server failed to start');
    const ready = await fetch(`http://127.0.0.1:${port}/__fixture/timings`, { signal: AbortSignal.timeout(500) })
      .then(response => response.ok).catch(() => false);
    if (ready) break;
    await delay(200);
  }
  const child = spawn(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', ...args],
    { stdio: 'inherit', env, windowsHide: true });
  const [code] = await once(child, 'exit');
  const measured = await fetch(`http://127.0.0.1:${port}/__fixture/timings`, { signal: AbortSignal.timeout(2000) });
  await writeFile(`experiments/results/V3_HTTP_${mode}.json`, await measured.text());
  process.exitCode = code ?? 1;
} finally {
  stop();
}
