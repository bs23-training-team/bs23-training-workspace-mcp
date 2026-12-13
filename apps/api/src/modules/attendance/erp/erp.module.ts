import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DummyErpClient } from './dummy-erp.client.js';
import { ERP_CLIENT, type ErpClient } from './erp.client.js';
import { HttpErpClient } from './http-erp.client.js';

/**
 * Picks the ERP client by ERP_PROVIDER. Without it (an empty value counts as unset), the default is `dummy` everywhere except production,
 * where it is `http` (the empty stub), so a production start never fails on the dummy client's guard.
 * Setting ERP_PROVIDER=dummy in production still fails on purpose.
 */
export function createErpClient(cfg: ConfigService): ErpClient {
  const env = cfg.get<string>('NODE_ENV') ?? process.env['NODE_ENV'];
  const provider = cfg.get<string>('ERP_PROVIDER')?.trim() || (env === 'production' ? 'http' : 'dummy');
  return provider === 'http'
    ? new HttpErpClient(cfg) // EMPTY STUB now
    : new DummyErpClient(cfg);
}

@Module({
  providers: [{ provide: ERP_CLIENT, inject: [ConfigService], useFactory: createErpClient }],
  exports: [ERP_CLIENT],
})
export class ErpModule {}
