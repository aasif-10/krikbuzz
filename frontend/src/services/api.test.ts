import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildWsUrl } from './api';

describe('frontend api helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds WebSocket URL with matchId and since cursor from browser location', () => {
    vi.stubGlobal('window', {
      location: { protocol: 'https:', host: 'krikbuzz.example.com' },
    });
    const url = buildWsUrl('demo', 125);
    expect(url).toBe('wss://krikbuzz.example.com/ws?matchId=demo&since=125');
  });
});
