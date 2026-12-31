import { describe, expect, it } from 'vitest';
import type { UserListItem } from '@/features/reports/types';
import { canRequestReport, pickSelectedUser, pmReportScreen } from '@/features/reports/userSelection';

const user = (userId: string) => ({ userId, name: userId }) as unknown as UserListItem;

describe('PM report user selection', () => {
  it('empty list: selects nobody, shows the empty state and allows no report request', () => {
    const selected = pickSelectedUser([], '');
    expect(selected).toBe('');
    expect(pmReportScreen('ready', [])).toBe('empty');
    expect(canRequestReport(selected)).toBe(false);
  });

  it('empty list never keeps an earlier selection', () => {
    expect(pickSelectedUser([], 'BS23001')).toBe('');
  });

  it('non-empty list: selects the first user and shows the report', () => {
    const users = [user('A1'), user('B2')];
    const selected = pickSelectedUser(users, '');
    expect(selected).toBe('A1');
    expect(pmReportScreen('ready', users)).toBe('report');
    expect(canRequestReport(selected)).toBe(true);
  });

  it('keeps the previous selection when it is still in the list, else the first user', () => {
    const users = [user('A1'), user('B2')];
    expect(pickSelectedUser(users, 'B2')).toBe('B2');
    expect(pickSelectedUser(users, 'gone')).toBe('A1');
  });

  it('shows no report while loading or after a load error', () => {
    expect(pmReportScreen('loading', [])).toBe('loading');
    expect(pmReportScreen('error', [])).toBe('error');
    expect(canRequestReport('  ')).toBe(false);
  });
});
