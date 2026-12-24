import { NotImplementedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { ErpAttendanceRecord, ErpClient, ErpHoliday } from './erp.client.js';

/**
 * EMPTY STUB. This is the one place for the real ERP API (v2).
 * See docs/erp-v2-handover.md.
 */
export class HttpErpClient implements ErpClient {
  readonly mode = 'LIVE' as const;

  // oxlint-disable-next-line no-unused-private-class-members -- kept for the v2 ERP client, which will read its settings from cfg; the parameter keeps the DI wiring and `new HttpErpClient(config)` working
  constructor(private readonly cfg: ConfigService) {}

  async fetchAttendance(): Promise<ErpAttendanceRecord[]> {
    // TODO(v2): call the Brain Station 23 ERP API and map the payload to ErpAttendanceRecord.
    throw new NotImplementedException('ERP API is not connected. Implement HttpErpClient in v2.');
  }

  async fetchHolidays(): Promise<ErpHoliday[]> {
    // TODO(v2): same as above.
    throw new NotImplementedException('ERP API is not connected. Implement HttpErpClient in v2.');
  }
}
