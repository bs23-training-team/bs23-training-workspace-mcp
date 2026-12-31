import { describe, expect, it } from 'vitest';
import { isBlockedAddress, isSafeUrl } from '../../../../src/modules/course/url-address.js';

describe('isBlockedAddress', () => {
  const blocked = [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    'fd00::1',
    '::ffff:127.0.0.1',
  ];

  for (const address of blocked) {
    it(`blocks ${address}`, () => {
      expect(isBlockedAddress(address)).toBe(true);
    });
  }

  it('allows a public address', () => {
    expect(isBlockedAddress('93.184.216.34')).toBe(false);
  });
});

describe('isSafeUrl', () => {
  const lookup = async (): Promise<string[]> => ['93.184.216.34'];

  it('allows an https URL that resolves to a public address', async () => {
    expect(await isSafeUrl('https://example.com/docs', lookup)).toBe(true);
  });

  it('refuses http', async () => {
    expect(await isSafeUrl('http://example.com/docs', lookup)).toBe(false);
  });

  it('refuses a URL with credentials', async () => {
    expect(await isSafeUrl('https://user:pass@example.com/docs', lookup)).toBe(
      false,
    );
  });

  it('refuses a host that resolves to a private address', async () => {
    const privateLookup = async (): Promise<string[]> => ['192.168.1.10'];
    expect(await isSafeUrl('https://example.com/docs', privateLookup)).toBe(
      false,
    );
  });

  it('refuses a host that resolves to both a public and a private address', async () => {
    const mixedLookup = async (): Promise<string[]> => [
      '93.184.216.34',
      '127.0.0.1',
    ];
    expect(await isSafeUrl('https://example.com/docs', mixedLookup)).toBe(
      false,
    );
  });

  it('refuses a host that does not resolve', async () => {
    const failingLookup = async (): Promise<string[]> => {
      throw new Error('ENOTFOUND');
    };
    expect(await isSafeUrl('https://example.com/docs', failingLookup)).toBe(
      false,
    );
  });

  it('refuses a string that is not a URL', async () => {
    expect(await isSafeUrl('not a url', lookup)).toBe(false);
  });
});
