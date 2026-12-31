import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  ActivePolicyResponse,
  PolicyContent,
  PolicyDraftDetail,
  PolicyVersionSummary,
  UpdatePolicyDraftInput,
} from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PdfRejectedError, readPdfText } from './pdf-reader.js';
import { PolicyContentError, validatePolicyContent, validateTitle } from './policy-content.js';
import { POLICY_LIMITS, type PolicyLimits } from './policy.config.js';
import { POLICY_FILE_STORAGE, type PolicyFileStorage } from './policy-file-storage.js';
import type { PolicyActor } from './policy.actor.js';
import { sectionize } from './sectionize.js';

export type UploadedPdf = { buffer: Buffer; originalname: string } | undefined;

const SUMMARY_SELECT = {
  id: true,
  version: true,
  title: true,
  status: true,
  originalFileName: true,
  sizeBytes: true,
  pageCount: true,
  uploadedById: true,
  publishedById: true,
  publishedAt: true,
  createdAt: true,
} as const;

type SummaryRow = {
  id: string;
  version: number;
  title: string;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  originalFileName: string;
  sizeBytes: number;
  pageCount: number;
  uploadedById: string;
  publishedById: string | null;
  publishedAt: Date | null;
  createdAt: Date;
};

const toSummary = (row: SummaryRow): PolicyVersionSummary => ({
  id: row.id,
  version: row.version,
  title: row.title,
  status: row.status,
  originalFileName: row.originalFileName,
  sizeBytes: row.sizeBytes,
  pageCount: row.pageCount,
  uploadedById: row.uploadedById,
  publishedById: row.publishedById,
  publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
  createdAt: row.createdAt.toISOString(),
});

const isUniqueViolation = (error: unknown) =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

const fail = (Exception: new (body: object) => HttpException, code: string, message: string) =>
  new Exception({ message, code });

/** A name for the list only. Never used as a storage key or a path. */
function displayName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const base = (raw.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return (base || 'policy.pdf').slice(0, 200);
}

@Injectable()
export class PolicyService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(POLICY_FILE_STORAGE) private readonly storage: PolicyFileStorage,
    @Inject(POLICY_LIMITS) private readonly limits: PolicyLimits,
  ) {}

  /**
   * Reads the PDF and saves a DRAFT. Extraction is heuristic (see sectionize.ts): tables, multi-column
   * pages and images are not kept, which is why a PM reviews the draft before publishing.
   */
  async createDraft(actor: PolicyActor, file: UploadedPdf): Promise<PolicyDraftDetail> {
    if (!file) throw fail(BadRequestException, 'MISSING_FILE', 'Choose a PDF file to upload (form field "file").');
    if (file.buffer.length > this.limits.maxFileBytes) {
      throw fail(PayloadTooLargeException, 'FILE_TOO_LARGE', `The file is larger than ${Math.floor(this.limits.maxFileBytes / 1024 / 1024)} MB.`);
    }

    let extracted;
    try {
      extracted = await readPdfText(file.buffer, this.limits);
    } catch (error) {
      if (error instanceof PdfRejectedError) {
        const status = error.code === 'NOT_A_PDF' ? HttpStatus.UNSUPPORTED_MEDIA_TYPE : HttpStatus.UNPROCESSABLE_ENTITY;
        throw new HttpException({ message: error.message, code: error.code }, status);
      }
      throw error;
    }

    const result = sectionize(extracted.pages);
    if (result.characterCount < 20 || result.content.sections.length === 0) {
      throw fail(
        UnprocessableEntityException,
        'NO_TEXT_LAYER',
        'No text could be read from this PDF. It may be a scan or an image. Scanned PDFs are not supported.',
      );
    }

    let content: PolicyContent;
    let title: string;
    const fileName = displayName(file.originalname);
    try {
      content = validatePolicyContent(result.content);
      title = validateTitle(result.title ?? (fileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Policy'));
    } catch (error) {
      if (error instanceof PolicyContentError) {
        throw fail(UnprocessableEntityException, 'CONTENT_TOO_LARGE', `The text in this PDF cannot be imported. ${error.message}`);
      }
      throw error;
    }

    // The version number is max + 1 inside one transaction. Uploads of one workspace take turns on an advisory
    // lock, so the numbers they read never overlap and every upload of a burst succeeds. Without the lock four
    // uploads at the same moment all read the same maximum, and with three retries the fourth always lost and
    // surfaced as a 500. The unique (workspaceId, version) index stays as the last guard: if it still fires after
    // the retries, the PM gets a 409 and can upload again.
    let row: SummaryRow | undefined;
    for (let attempt = 0; attempt < 3 && !row; attempt++) {
      try {
        row = await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`policy-version:${actor.workspaceId}`}))`;
          const last = await tx.policyVersion.aggregate({ where: { workspaceId: actor.workspaceId }, _max: { version: true } });
          return tx.policyVersion.create({
            data: {
              workspaceId: actor.workspaceId,
              version: (last._max.version ?? 0) + 1,
              title,
              status: 'DRAFT',
              content: content as unknown as object,
              originalFileName: fileName,
              mimeType: 'application/pdf',
              sizeBytes: file.buffer.length,
              pageCount: extracted.pageCount,
              uploadedById: actor.accountId,
            },
            select: SUMMARY_SELECT,
          });
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        if (attempt === 2) {
          throw fail(ConflictException, 'UPLOAD_CONFLICT', 'Other uploads were saved at the same moment, so this one could not get a version number. Upload the file again.');
        }
      }
    }
    if (!row) throw new InternalServerErrorException('The draft could not be saved.');

    try {
      await this.storage.put({ workspaceId: actor.workspaceId, versionId: row.id, data: file.buffer });
    } catch (error) {
      // A draft without its original PDF must not stay behind.
      await this.prisma.policyVersion.deleteMany({ where: { id: row.id, workspaceId: actor.workspaceId, status: 'DRAFT' } });
      throw error;
    }
    return { ...toSummary(row), content };
  }

  async getDraft(actor: PolicyActor, id: string): Promise<PolicyDraftDetail> {
    const row = await this.prisma.policyVersion.findFirst({
      where: { id, workspaceId: actor.workspaceId, status: 'DRAFT' },
      select: { ...SUMMARY_SELECT, content: true },
    });
    if (!row) throw fail(NotFoundException, 'DRAFT_NOT_FOUND', 'This draft does not exist.');
    return { ...toSummary(row), content: validatePolicyContent(row.content) };
  }

  async updateDraft(actor: PolicyActor, id: string, input: UpdatePolicyDraftInput): Promise<PolicyDraftDetail> {
    const data: { title?: string; content?: object } = {};
    try {
      if (input.title !== undefined) data.title = validateTitle(input.title);
      if (input.content !== undefined) {
        const content = validatePolicyContent(input.content);
        if (content.sections.length === 0) throw new PolicyContentError(['A policy needs at least one section.']);
        data.content = content as unknown as object;
      }
    } catch (error) {
      if (error instanceof PolicyContentError) throw fail(BadRequestException, 'INVALID_CONTENT', error.message);
      throw error;
    }
    if (Object.keys(data).length > 0) {
      const { count } = await this.prisma.policyVersion.updateMany({
        where: { id, workspaceId: actor.workspaceId, status: 'DRAFT' },
        data,
      });
      if (count === 0) await this.explainMissingDraft(actor, id);
    }
    return this.getDraft(actor, id);
  }

  /** Makes the draft ACTIVE and the current ACTIVE version ARCHIVED, in one transaction. */
  async publishDraft(actor: PolicyActor, id: string): Promise<PolicyVersionSummary> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const draft = await tx.policyVersion.findFirst({
          where: { id, workspaceId: actor.workspaceId },
          select: { id: true, status: true, content: true },
        });
        if (!draft) throw fail(NotFoundException, 'DRAFT_NOT_FOUND', 'This draft does not exist.');
        if (draft.status !== 'DRAFT') throw fail(ConflictException, 'NOT_A_DRAFT', 'Only a draft can be published.');
        if (validatePolicyContent(draft.content).sections.length === 0) {
          throw fail(UnprocessableEntityException, 'EMPTY_POLICY', 'A policy needs at least one section.');
        }
        await tx.policyVersion.updateMany({ where: { workspaceId: actor.workspaceId, status: 'ACTIVE' }, data: { status: 'ARCHIVED' } });
        const { count } = await tx.policyVersion.updateMany({
          where: { id, workspaceId: actor.workspaceId, status: 'DRAFT' },
          data: { status: 'ACTIVE', publishedAt: new Date(), publishedById: actor.accountId },
        });
        if (count !== 1) throw fail(ConflictException, 'NOT_A_DRAFT', 'Only a draft can be published.');
        return toSummary(await tx.policyVersion.findUniqueOrThrow({ where: { id }, select: SUMMARY_SELECT }));
      });
    } catch (error) {
      // Two PMs published at the same moment: the database allows only one ACTIVE version.
      if (isUniqueViolation(error)) throw fail(ConflictException, 'PUBLISH_CONFLICT', 'Another version was published at the same time. Reload and try again.');
      throw error;
    }
  }

  /** Rollback: an ARCHIVED version becomes ACTIVE again and the current ACTIVE one is archived. */
  async activateVersion(actor: PolicyActor, id: string): Promise<PolicyVersionSummary> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const target = await tx.policyVersion.findFirst({ where: { id, workspaceId: actor.workspaceId }, select: { id: true, status: true } });
        if (!target) throw fail(NotFoundException, 'VERSION_NOT_FOUND', 'This version does not exist.');
        if (target.status === 'ACTIVE') throw fail(ConflictException, 'ALREADY_ACTIVE', 'This version is already the published policy.');
        if (target.status !== 'ARCHIVED') throw fail(ConflictException, 'NOT_ARCHIVED', 'Publish a draft instead of activating it.');
        await tx.policyVersion.updateMany({ where: { workspaceId: actor.workspaceId, status: 'ACTIVE' }, data: { status: 'ARCHIVED' } });
        const { count } = await tx.policyVersion.updateMany({
          where: { id, workspaceId: actor.workspaceId, status: 'ARCHIVED' },
          data: { status: 'ACTIVE', publishedAt: new Date(), publishedById: actor.accountId },
        });
        if (count !== 1) throw fail(ConflictException, 'NOT_ARCHIVED', 'This version can no longer be activated.');
        return toSummary(await tx.policyVersion.findUniqueOrThrow({ where: { id }, select: SUMMARY_SELECT }));
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw fail(ConflictException, 'PUBLISH_CONFLICT', 'Another version was published at the same time. Reload and try again.');
      throw error;
    }
  }

  async listVersions(actor: PolicyActor): Promise<PolicyVersionSummary[]> {
    const rows = await this.prisma.policyVersion.findMany({
      where: { workspaceId: actor.workspaceId },
      select: SUMMARY_SELECT,
      orderBy: { version: 'desc' },
      take: 200,
    });
    return rows.map(toSummary);
  }

  /** What every signed-in user reads. */
  async getActive(actor: PolicyActor): Promise<ActivePolicyResponse> {
    const row = await this.prisma.policyVersion.findFirst({
      where: { workspaceId: actor.workspaceId, status: 'ACTIVE' },
      select: { id: true, version: true, title: true, publishedAt: true, content: true },
    });
    if (!row || !row.publishedAt) throw fail(NotFoundException, 'POLICY_NOT_PUBLISHED', 'No policy has been published yet.');
    return { id: row.id, version: row.version, title: row.title, publishedAt: row.publishedAt.toISOString(), content: validatePolicyContent(row.content) };
  }

  async getOriginalFile(actor: PolicyActor, id: string): Promise<{ fileName: string; data: Buffer }> {
    const version = await this.prisma.policyVersion.findFirst({
      where: { id, workspaceId: actor.workspaceId },
      select: { id: true, originalFileName: true },
    });
    if (!version) throw fail(NotFoundException, 'VERSION_NOT_FOUND', 'This version does not exist.');
    const data = await this.storage.get({ workspaceId: actor.workspaceId, versionId: version.id });
    if (!data) throw fail(NotFoundException, 'FILE_MISSING', 'The original PDF is not available.');
    return { fileName: version.originalFileName, data };
  }

  private async explainMissingDraft(actor: PolicyActor, id: string): Promise<never> {
    const existing = await this.prisma.policyVersion.findFirst({ where: { id, workspaceId: actor.workspaceId }, select: { status: true } });
    if (!existing) throw fail(NotFoundException, 'DRAFT_NOT_FOUND', 'This draft does not exist.');
    throw fail(ConflictException, 'NOT_A_DRAFT', 'Only a draft can be edited.');
  }
}
