import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { SupabaseStorageService } from '../../../../src/modules/course/supabase-storage.service.js';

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

  const start = (values: Record<string, string>) => new SupabaseStorageService(config(values)).onModuleInit();
  const supabase = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-key-value' };

  it('deletes lesson files from the disk, treats a missing file as deleted, and returns no failure', async () => {
    const storage = new SupabaseStorageService(config({ LESSON_STORAGE: 'local' }));
    await storage.uploadLessonMarkdown('w/c/a.md', '# a');
    await expect(storage.deleteLessonFiles(['w/c/a.md', 'w/c/a.md', 'w/c/never-there.md', ''])).resolves.toEqual([]);
    await expect(storage.downloadLessonMarkdown('w/c/a.md')).resolves.toBeNull();
    await expect(storage.deleteLessonFiles([])).resolves.toEqual([]);
  });

  it('on Supabase, removes in chunks and returns the paths of a chunk that failed, never throwing', async () => {
    const storage = new SupabaseStorageService(config(supabase));
    const remove = vi.fn().mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: 'x' } });
    (storage as unknown as { client: unknown }).client = { storage: { from: () => ({ remove }) } };
    const paths = Array.from({ length: 150 }, (_, n) => `p${n}.md`);
    const failed = await storage.deleteLessonFiles(paths);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(failed).toEqual(paths.slice(100));
    remove.mockRejectedValueOnce(new Error('network'));
    await expect(storage.deleteLessonFiles(['a.md'])).resolves.toEqual(['a.md']);
  });

  it('uses the disk only with LESSON_STORAGE=local', () => {
    expect(new SupabaseStorageService(config({ LESSON_STORAGE: 'local' })).usesLocalStorage()).toBe(true);
    for (const values of [{} as Record<string, string>, { NODE_ENV: 'test' }, { NODE_ENV: 'development' }, supabase, { LESSON_STORAGE: 'supabase' }]) {
      expect(new SupabaseStorageService(config(values)).usesLocalStorage()).toBe(false);
    }
  });

  it('starts with the local flag outside production and logs the storage once, without a secret', () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    expect(() => start({ LESSON_STORAGE: 'local' })).not.toThrow();
    expect(() => start({ LESSON_STORAGE: 'local', NODE_ENV: 'development' })).not.toThrow();
    expect(log).toHaveBeenCalledWith('Lesson storage: local (.local-storage, development only).');
    log.mockRestore();
  });

  it('starts with Supabase configured and logs it, without a secret', () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    expect(() => start({ ...supabase, NODE_ENV: 'production' })).not.toThrow();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('Lesson storage: supabase.');
    expect(JSON.stringify(log.mock.calls)).not.toContain('service-key-value');
    log.mockRestore();
  });

  it('refuses to start without the flag and without Supabase, naming the variables and never a value', () => {
    expect(() => start({})).toThrow('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
    expect(() => start({ SUPABASE_URL: 'https://x.supabase.co' })).toThrow(/Set SUPABASE_SERVICE_ROLE_KEY,/);
    let message = '';
    try {
      start({ SUPABASE_SERVICE_ROLE_KEY: 'service-key-value', NODE_ENV: 'production' });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('SUPABASE_URL');
    expect(message).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(message).not.toContain('service-key-value');
  });

  it('refuses LESSON_STORAGE=local in production, even when Supabase is configured', () => {
    expect(() => start({ LESSON_STORAGE: 'local', NODE_ENV: 'production' })).toThrow('not allowed in production');
    expect(() => start({ LESSON_STORAGE: 'local', NODE_ENV: 'production', ...supabase })).toThrow('not allowed in production');
  });

  it('writes and reads a lesson under .local-storage and answers null for a missing file', async () => {
    const storage = new SupabaseStorageService(config({ LESSON_STORAGE: 'local' }));
    expect(await storage.uploadLessonMarkdown('ws/course/lesson.md', '# Hello')).toBe('ws/course/lesson.md');
    expect(await readFile(join(dir, '.local-storage', 'ws/course/lesson.md'), 'utf-8')).toBe('# Hello');
    expect(await storage.downloadLessonMarkdown('ws/course/lesson.md')).toBe('# Hello');
    expect(await storage.downloadLessonMarkdown('ws/course/none.md')).toBeNull();
  });

  it('refuses a path that leaves the storage folder', async () => {
    const storage = new SupabaseStorageService(config({ LESSON_STORAGE: 'local' }));
    await expect(storage.uploadLessonMarkdown('../escape.md', 'x')).rejects.toThrow('Invalid file path.');
  });

  it('in production without Supabase configuration still fails as before', async () => {
    const storage = new SupabaseStorageService(config({ NODE_ENV: 'production' }));
    await expect(storage.uploadLessonMarkdown('a/b.md', 'x')).rejects.toThrow('File storage is not configured.');
  });
});
