import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { configureApp } from '../../../../src/config/configure-app.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { ReportsController } from '../../../../src/modules/reports/reports.controller.js';
import { ReportsService } from '../../../../src/modules/reports/reports.service.js';

/**
 * The report PDF record is gone: `POST /pm/reports/:id/versions/:versionId/pdf` is not a route any more, so it answers
 * 404 even for a signed-in PM. The guards are replaced by ones that let a PM in, so a 404 can only mean "no such route".
 * The browser's print dialog is what makes a PDF now; the API stores nothing.
 */
describe('removed report route', () => {
  let app: INestApplication;
  const reports = { getVersion: vi.fn(async () => ({ id: 'v1' })) };

  beforeAll(async () => {
    const signedInPm = {
      canActivate: (context: ExecutionContext) => {
        context.switchToHttp().getRequest<{ user: unknown }>().user = { sub: 'PM001', role: 'PM', workspaceId: 'w1' };
        return true;
      },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ReportsController],
      providers: [{ provide: ReportsService, useValue: reports }],
    })
      .overrideGuard(JwtAuthGuard).useValue(signedInPm)
      .overrideGuard(RolesGuard).useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('POST /pm/reports/:id/versions/:versionId/pdf answers 404, while a route that stayed still answers', async () => {
    await request(app.getHttpServer()).get('/pm/reports/r1/versions/v1').expect(200);
    await request(app.getHttpServer()).post('/pm/reports/r1/versions/v1/pdf').expect(404);
  });
});
