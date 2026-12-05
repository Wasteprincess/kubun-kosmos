import { serve } from '@hono/node-server';
import { app } from './app.js';
const port = +(process.env.PORT || 8787);
serve({ fetch: app.fetch, port });
console.log(`Kubun-Kosmos API auf http://localhost:${port}`);
