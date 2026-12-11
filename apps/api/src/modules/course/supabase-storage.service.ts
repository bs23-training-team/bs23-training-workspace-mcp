import {
  Injectable,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

/** Where lesson files go when Supabase is not configured outside production. Ignored by git. */
export const LOCAL_STORAGE_DIR = '.local-storage';

@Injectable()
export class SupabaseStorageService {
  private client?: SupabaseClient;
  private bucketName: string;

  constructor(private readonly config: ConfigService) {
    this.bucketName =
      this.config.get<string>('SUPABASE_BUCKET_NAME') || 'course-lessons';
  }

  /**
   * The client is created on first use, so the API still starts without the
   * credentials. A missing credential means the lesson files cannot be stored.
   */
  private get supabase(): SupabaseClient {
    if (!this.client) {
      const url = this.config.get<string>('SUPABASE_URL');
      const serviceRoleKey = this.config.get<string>(
        'SUPABASE_SERVICE_ROLE_KEY',
      );
      if (!url || !serviceRoleKey) {
        throw new ServiceUnavailableException(
          'File storage is not configured.',
        );
      }
      this.client = createClient(url, serviceRoleKey);
    }
    return this.client;
  }

  /**
   * True when files go to the local disk: no SUPABASE_URL and not production. In production a
   * missing Supabase configuration still fails as before.
   */
  usesLocalStorage(): boolean {
    return (
      !this.config.get<string>('SUPABASE_URL') &&
      this.config.get<string>('NODE_ENV') !== 'production'
    );
  }

  /** The disk path of a stored file. A path that leaves the storage folder is refused. */
  private localPath(filePath: string): string {
    const root = resolve(process.cwd(), LOCAL_STORAGE_DIR);
    const full = resolve(join(root, filePath));
    if (!full.startsWith(root + sep)) {
      throw new InternalServerErrorException('Invalid file path.');
    }
    return full;
  }

  /** Uploads the lesson markdown and returns the path it was stored under. */
  async uploadLessonMarkdown(
    filePath: string,
    markdownContent: string,
  ): Promise<string> {
    if (this.usesLocalStorage()) {
      const full = this.localPath(filePath);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, markdownContent, 'utf-8');
      return filePath;
    }
    const fileBuffer = Buffer.from(markdownContent, 'utf-8');

    const { data, error } = await this.supabase.storage
      .from(this.bucketName)
      .upload(filePath, fileBuffer, {
        contentType: 'text/markdown; charset=utf-8',
        upsert: true,
      });

    if (error) {
      throw new InternalServerErrorException(
        `Supabase upload failed: ${error.message}`,
      );
    }

    return data.path;
  }

  /**
   * Reads the markdown of a lesson from the private bucket.
   *
   * Returns null when the file is not there: a lesson created by hand has a
   * file path but no file yet.
   */
  async downloadLessonMarkdown(filePath: string): Promise<string | null> {
    if (this.usesLocalStorage()) {
      try {
        return await readFile(this.localPath(filePath), 'utf-8');
      } catch (e: unknown) {
        if ((e as { code?: string }).code === 'ENOENT') return null;
        throw e;
      }
    }
    const { data, error } = await this.supabase.storage
      .from(this.bucketName)
      .download(filePath);

    if (error || !data) {
      if (isNotFound(error)) return null;
      throw new InternalServerErrorException(
        `Supabase download failed: ${error?.message ?? 'no data'}`,
      );
    }

    return await data.text();
  }
}

/** True when Supabase reports that the file does not exist. */
function isNotFound(
  error: { statusCode?: string | number; message?: string } | null,
): boolean {
  if (!error) return false;
  return (
    String(error.statusCode ?? '') === '404' ||
    /not found/i.test(error.message ?? '')
  );
}
