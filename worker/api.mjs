import { handleApi as handleAuth, json } from './auth.mjs';
import { handleWorkspace } from './workspace.mjs';

export function handleApi(request, env, connectSocket, ctx) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/auth/')) return handleAuth(request, env, connectSocket, ctx);
  if (!env.DB || !env.AUTH_SECRET) return json({ error: 'The service is not configured' }, 503);
  if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) return json({ error: 'Invalid origin' }, 403);
  return handleWorkspace(request, env, connectSocket, ctx);
}
