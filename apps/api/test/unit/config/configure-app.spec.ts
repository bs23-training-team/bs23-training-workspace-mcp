import { Body, Controller, Get, type INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import request from 'supertest';
import { AppValidationPipe, configureApp } from '../../../src/config/configure-app.js';

class PingDto {
  @IsString()
  name!: string;
}

@Controller()
class PingController {
  @Get('ping')
  ping() {
    return { ok: true };
  }

  @Post('ping')
  echo(@Body() body: PingDto) {
    return body;
  }
}

describe('configureApp', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [PingController] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(() => app.close());

  it('sends a CSP for a JSON API, nosniff and HSTS, and no X-Powered-By', async () => {
    const res = await request(app.getHttpServer()).get('/ping').expect(200);
    expect(res.headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none';base-uri 'none';form-action 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('drops fields a DTO does not declare (whitelist) and still validates the ones it does', async () => {
    const ok = await request(app.getHttpServer()).post('/ping').send({ name: 'Rina', isAdmin: true }).expect(201);
    expect(ok.body).toEqual({ name: 'Rina' });
    await request(app.getHttpServer()).post('/ping').send({ name: 5 }).expect(400);
  });

  it('answers a malformed JSON body with a generic 400 that does not repeat the parser message', async () => {
    const res = await request(app.getHttpServer()).post('/ping').set('content-type', 'application/json').send('{"name": ').expect(400);
    expect(res.body).toEqual({ statusCode: 400, error: 'Bad Request', message: 'The request body is not valid.' });
    expect(JSON.stringify(res.body)).not.toMatch(/position|token|JSON/i);
  });

  it('still refuses a body over the size limit with 413', async () => {
    await request(app.getHttpServer()).post('/ping').set('content-type', 'application/json').send({ name: 'a'.repeat(200_000) }).expect(413);
  });
});

describe('AppValidationPipe', () => {
  class Strict {
    @IsString()
    name!: string;

    static readonly forbidUnknownFields = true;
  }

  it('refuses an unknown field of a DTO that sets forbidUnknownFields, and strips it for any other DTO', async () => {
    const pipe = new AppValidationPipe();
    await expect(pipe.transform({ name: 'a', extra: 1 }, { type: 'body', metatype: Strict })).rejects.toThrow();
    await expect(pipe.transform({ name: 'a', extra: 1 }, { type: 'body', metatype: PingDto })).resolves.toEqual({ name: 'a' });
  });
});
