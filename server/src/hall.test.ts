import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import type { AccountStore } from './accounts.js';
import { registerHall } from './hall.js';

afterEach(() => { vi.unstubAllEnvs(); });

it('keeps non-hall routes available after invalid directory configuration', async () => {
  vi.stubEnv('OPEN_GAMES', 'rento,holdem');
  vi.stubEnv('RENTO_PUBLIC_PORT', '3001');
  vi.stubEnv('HOLDEM_PUBLIC_PORT', '3001');
  const app = Fastify();
  try {
    app.get('/', async () => 'web');
    registerHall(app, {} as AccountStore, 3001);
    expect((await app.inject('/')).body).toBe('web');
    expect((await app.inject('/api/games')).statusCode).toBe(503);
  } finally { await app.close(); }
});

it('requires an active session and refuses tickets for closed games', async () => {
  vi.stubEnv('HALL_SSO_KEY', 'ab'.repeat(32));
  vi.stubEnv('OPEN_GAMES', '');
  const app = Fastify();
  try {
    registerHall(app, {authenticate: (t: unknown) => t === 'active' ? {id:'test'} : null} as unknown as AccountStore, 3001);
    const request = {method:'POST', url:'/api/hall/ticket'} as const;
    expect((await app.inject(request)).statusCode).toBe(401);
    expect((await app.inject({...request, headers:{authorization:'Bearer active'}})).statusCode).toBe(503);
  } finally { await app.close(); }
});
