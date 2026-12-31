import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { configureApp } from '../../../../src/config/configure-app.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { SprintController } from '../../../../src/modules/sprint/sprint.controller.js';
import { SprintService } from '../../../../src/modules/sprint/sprint.service.js';

/**
 * The meeting banner is gone: `GET /sprint/meeting` is not a route any more, so it answers 404 even for a signed-in
 * trainee. The sign-in guard is replaced by one that signs a trainee in, so a 404 here can only mean "no such route".
 */
describe('removed sprint route', () => {
  let app: INestApplication;
  const sprint = { getBoard: vi.fn(async () => ({ date: '2026-12-01', tasks: [] })) };

  beforeAll(async () => {
    const open = { canActivate: () => true };
    const signedIn = {
      canActivate: (context: ExecutionContext) => {
        context.switchToHttp().getRequest<{ user: unknown }>().user = {
          sub: 'BS23001', role: 'USER', workspaceId: 'w1',
        };
        return true;
      },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [SprintController],
      providers: [{ provide: SprintService, useValue: sprint }],
    })
      .overrideGuard(JwtAuthGuard).useValue(signedIn)
      .overrideGuard(RolesGuard).useValue(open)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('GET /sprint/meeting answers 404, while a route that stayed still answers', async () => {
    await request(app.getHttpServer()).get('/sprint/board?date=2026-12-01').expect(200);
    await request(app.getHttpServer()).get('/sprint/meeting').expect(404);
  });
});
