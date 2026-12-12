import { describe, expect, it } from 'vitest';
import { sameOriginAssetUrl } from './assetUrl';

describe('sameOriginAssetUrl', () => {
  const page = 'https://1.2.3.4:3001/editor';

  it('keeps same-origin URLs', () => {
    expect(sameOriginAssetUrl('https://1.2.3.4:3001/assets/sim.worker-abc.js', page)).toBe('https://1.2.3.4:3001/assets/sim.worker-abc.js');
    expect(sameOriginAssetUrl('/assets/sim.worker-abc.js', page)).toBe('https://1.2.3.4:3001/assets/sim.worker-abc.js');
  });

  it('maps a jsDelivr build file to the same file on the game server', () => {
    const cdn = 'https://cdn.jsdelivr.net/gh/owner/repo@0123abcd/assets/sim.worker-abc.js';
    expect(sameOriginAssetUrl(cdn, page)).toBe('https://1.2.3.4:3001/assets/sim.worker-abc.js');
  });
});
