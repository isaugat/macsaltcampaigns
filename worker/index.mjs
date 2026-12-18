import { connect } from 'cloudflare:sockets';
import { handleApi } from './api.mjs';
import { cleanup } from './workspace.mjs';

// One Worker serves API routes; matching static files are served without invoking it.
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return handleApi(request, env, connect, ctx);
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Site assets are not configured', { status: 503 });
  },
  async scheduled(_event, env) { await cleanup(env); },
};
