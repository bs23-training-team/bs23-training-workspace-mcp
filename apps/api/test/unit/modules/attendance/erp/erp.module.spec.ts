import { NotImplementedException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { DummyErpClient } from '../../../../../src/modules/attendance/erp/dummy-erp.client.js';
import { ERP_CLIENT, type ErpClient } from '../../../../../src/modules/attendance/erp/erp.client.js';
import { ErpModule } from '../../../../../src/modules/attendance/erp/erp.module.js';
import { HttpErpClient } from '../../../../../src/modules/attendance/erp/http-erp.client.js';

async function clientFor(values: Record<string, string>): Promise<ErpClient> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, ignoreEnvVars: true, load: [() => values] }),
      ErpModule,
    ],
  }).compile();
  return moduleRef.get<ErpClient>(ERP_CLIENT);
}

describe('ErpModule', () => {
  it('uses the dummy client by default', async () => {
    const client = await clientFor({});
    expect(client).toBeInstanceOf(DummyErpClient);
    expect(client.mode).toBe('SAMPLE');
  });

  it('treats an empty ERP_PROVIDER as unset: dummy outside production, http in production', async () => {
    expect(await clientFor({ ERP_PROVIDER: '' })).toBeInstanceOf(DummyErpClient);
    expect(await clientFor({ ERP_PROVIDER: '  ', NODE_ENV: 'production' })).toBeInstanceOf(HttpErpClient);
  });

  it('uses the dummy client when ERP_PROVIDER=dummy', async () => {
    expect(await clientFor({ ERP_PROVIDER: 'dummy' })).toBeInstanceOf(DummyErpClient);
  });

  it('defaults to the empty HTTP client in production, so the app still starts', async () => {
    expect(await clientFor({ NODE_ENV: 'production' })).toBeInstanceOf(HttpErpClient);
  });

  it('ERP_PROVIDER=dummy in production fails on purpose', async () => {
    await expect(clientFor({ NODE_ENV: 'production', ERP_PROVIDER: 'dummy' })).rejects.toThrow(/blocked in production/);
  });

  it('uses the empty HTTP client when ERP_PROVIDER=http', async () => {
    const client = await clientFor({ ERP_PROVIDER: 'http' });
    expect(client).toBeInstanceOf(HttpErpClient);
    expect(client.mode).toBe('LIVE');
  });
});

describe('HttpErpClient (empty stub)', () => {
  it('throws NotImplementedException from both methods', async () => {
    const c: ErpClient = new HttpErpClient({ get: () => undefined } as never);
    const range = { from: '2026-11-01', to: '2026-11-02' };
    await expect(c.fetchAttendance(range)).rejects.toBeInstanceOf(NotImplementedException);
    await expect(c.fetchHolidays(range)).rejects.toBeInstanceOf(NotImplementedException);
  });
});
