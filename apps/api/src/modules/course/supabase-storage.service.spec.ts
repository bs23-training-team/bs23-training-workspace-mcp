import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import { SupabaseStorageService } from './supabase-storage.service.js';

const config = (values: Record<string, string>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

describe('SupabaseStorageService: local storage switch', () => {
  let dir: string;
  let cwd: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'bs23-storage-'));
    cwd = vi.spyOn(process, 'cwd').mockReturnValue(dir);
  });
  afterEach(async () => {
    cwd.mockRestore();
    await rm(dir, { recursive: true, force: true });
  });

  it('uses the disk when SUPABASE_URL is not set and NODE_ENV is not production', () => {
    expect(new SupabaseStorageService(config({})).usesLocalStorage()).toBe(true);
    expect(new SupabaseStorageService(config({ NODE_ENV: 'test' })).usesLocalStorage()).toBe(true);
  });

  it('does not use the disk in production or when SUPABASE_URL is set', () => {
    expect(new SupabaseStorageService(config({ NODE_ENV: 'production' })).usesLocalStorage()).toBe(false);
    expect(new SupabaseStorageService(config({ SUPABASE_URL: 'https://x.supabase.co' })).usesLocalStorage()).toBe(false);
  });

  it('writes and reads a lesson under .local-storage and answers null for a missing file', async () => {
    const storage = new SupabaseStorageService(config({}));
    expect(await storage.uploadLessonMarkdown('ws/course/lesson.md', '# Hello')).toBe('ws/course/lesson.md');
    expect(await readFile(join(dir, '.local-storage', 'ws/course/lesson.md'), 'utf-8')).toBe('# Hello');
    expect(await storage.downloadLessonMarkdown('ws/course/lesson.md')).toBe('# Hello');
    expect(await storage.downloadLessonMarkdown('ws/course/none.md')).toBeNull();
  });

  it('refuses a path that leaves the storage folder', async () => {
    const storage = new SupabaseStorageService(config({}));
    await expect(storage.uploadLessonMarkdown('../escape.md', 'x')).rejects.toThrow('Invalid file path.');
  });

  it('in production without Supabase configuration still fails as before', async () => {
    const storage = new SupabaseStorageService(config({ NODE_ENV: 'production' }));
    await expect(storage.uploadLessonMarkdown('a/b.md', 'x')).rejects.toThrow('File storage is not configured.');
  });
});
