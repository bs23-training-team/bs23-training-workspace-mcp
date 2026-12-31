import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { YoutubeService } from '../../../../src/modules/course/youtube.service.js';

function makeService(env: Record<string, string> = {}) {
  return new YoutubeService(new ConfigService(env));
}

describe('YoutubeService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the configured key in the request URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ items: [{ id: { videoId: 'dQw4w9WgXcQ' } }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const service = makeService({ YOUTUBE_API_KEY: 'key-123' });
    await service.findBestVideos('react tutorial');

    expect(fetchMock).toHaveBeenCalled();
    const firstUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(firstUrl).toContain('key=key-123');
  });

  it('returns [] and does not call fetch when there is no key', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const service = makeService({});
    const picks = await service.findBestVideos('react tutorial');

    expect(picks).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns [] and does not call fetch when the key is empty', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const service = makeService({ YOUTUBE_API_KEY: '' });
    const picks = await service.findBestVideos('react tutorial');

    expect(picks).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('getByUrls does not call fetch when there is no key', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const service = makeService({});
    const picks = await service.getByUrls([
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    ]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(picks).toHaveLength(1);
    expect(picks[0]?.videoId).toBe('dQw4w9WgXcQ');
  });
});
