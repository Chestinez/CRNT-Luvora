import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { vector } from '@electric-sql/pglite-pgvector';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { readFile, readdir } from 'node:fs/promises';

export async function createIsolatedDatabase() {
  const db = await PGlite.create({ extensions: { pgcrypto, vector } });
  const migrations = new URL('../database/migrations/', import.meta.url);
  for (const name of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(name, migrations), 'utf8'));
  }
  const socket = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 1 });
  await socket.start();
  return {
    db, url: 'postgresql://postgres:postgres@' + socket.getServerConn() + '/postgres',
    async close() { await socket.stop(); await db.close(); },
  };
}
