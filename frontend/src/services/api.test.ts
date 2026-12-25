import { afterEach, describe, expect, it, vi } from 'vitest';

describe('frontend api helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('builds WebSocket URL with matchId and since cursor from browser location', async () => {
    vi.stubEnv('VITE_WS_URL', '');
    vi.stubEnv('VITE_API_URL', '');
    vi.stubGlobal('window', {
      location: { protocol: 'https:', host: 'krikbuzz.example.com' },
    });
    const { buildWsUrl } = await import('./api');
    const url = buildWsUrl('demo', 125);
    expect(url).toBe('wss://krikbuzz.example.com/ws?matchId=demo&since=125');
  });
});
