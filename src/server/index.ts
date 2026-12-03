import { serve } from '@hono/node-server';
import { resolve } from 'node:path';
import { createApp } from './app.js';
import { createDatabase } from './db/index.js';

const port = Number(process.env.PORT ?? 10_000);
const clientRoot = resolve(process.cwd(), 'dist/client');
const database = createDatabase();
const app = createApp({ db: database.db, clientRoot });

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Kas RT-ku berjalan di http://localhost:${info.port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    database.close();
    process.exit(0);
  });
}
