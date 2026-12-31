import {
  Injectable,
  InternalServerErrorException,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

/** Where lesson files go with LESSON_STORAGE=local (development, CI and the e2e tests only). Ignored by git. */
const LOCAL_STORAGE_DIR = '.local-storage';

/** The variables Supabase storage needs. Their values are never logged or put in a message. */
const SUPABASE_REQUIRED = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;

@Injectable()
export class SupabaseStorageService implements OnModuleInit {
  private readonly logger = new Logger(SupabaseStorageService.name);
  private client?: SupabaseClient;
  private bucketName: string;

  constructor(private readonly config: ConfigService) {
    this.bucketName =
      this.config.get<string>('SUPABASE_BUCKET_NAME') || 'course-lessons';
  }

  /**
   * Decides where lessons are stored and refuses to start on a setup that would lose them:
   * - LESSON_STORAGE=local writes to this server's disk, which is lost on the next deploy, so it is refused in production;
   * - anything else means Supabase, and the API does not start without its settings (the message names the variables, not their values).
   * Logs once which storage is used.
   */
  onModuleInit(): void {
    if (this.usesLocalStorage()) {
      if (this.config.get<string>('NODE_ENV') === 'production') {
        throw new Error(
          'LESSON_STORAGE=local is not allowed in production: lessons would be lost on the next deploy. Remove it and configure Supabase.',
        );
      }
      this.logger.log('Lesson storage: local (.local-storage, development only).');
      return;
    }
    const missing = SUPABASE_REQUIRED.filter((name) => !this.config.get<string>(name));
    if (missing.length > 0) {
      throw new Error(
        `Lesson storage is not configured. Set ${missing.join(' and ')}, or set LESSON_STORAGE=local for local development.`,
      );
    }
    this.logger.log('Lesson storage: supabase.');
  }

  /**
   * The client is created on first use. The start-up check above has already
   * made sure the credentials are there.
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

  /** True only when LESSON_STORAGE=local was set on purpose. Nothing else switches lessons to the disk. */
  usesLocalStorage(): boolean {
    return this.config.get<string>('LESSON_STORAGE') === 'local';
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
   * Deletes lesson files. Never throws: a file that cannot be deleted is returned in the list of failures,
   * so the caller can log it. A file that is not there is not a failure.
   */
  async deleteLessonFiles(filePaths: string[]): Promise<string[]> {
    const paths = [...new Set(filePaths.filter((p) => p))];
    if (paths.length === 0) return [];
    const failed: string[] = [];
    if (this.usesLocalStorage()) {
      for (const p of paths) {
        try {
          await rm(this.localPath(p), { force: true });
        } catch {
          failed.push(p);
        }
      }
      return failed;
    }
    for (let i = 0; i < paths.length; i += 100) {
      const chunk = paths.slice(i, i + 100);
      try {
        const { error } = await this.supabase.storage.from(this.bucketName).remove(chunk);
        if (error) failed.push(...chunk);
      } catch {
        failed.push(...chunk);
      }
    }
    return failed;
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
