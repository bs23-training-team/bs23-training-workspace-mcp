import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { AiAssessmentEvidenceService } from '../../../../src/modules/ai-assessment/ai-assessment-evidence.service.js';

describe('AiAssessmentEvidenceService.readWork', () => {
  it("is not found for a user outside the PM's workspace, and reads nothing else", async () => {
    const prisma = { user: { findFirst: vi.fn().mockResolvedValue(null) }, sprintTask: { findMany: vi.fn() }, $queryRaw: vi.fn() };
    const service = new AiAssessmentEvidenceService(prisma as never);
    await expect(service.readWork({ pmId: 'PM002', workspaceId: 'ws-1' }, 'BS23001', 'WEEKLY', new Date())).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: 'ws-1', userId: 'BS23001', archivedAt: null } }));
    expect(prisma.sprintTask.findMany).not.toHaveBeenCalled();
  });
});
