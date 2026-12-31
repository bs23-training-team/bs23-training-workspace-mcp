import { resolvePolicyLimits } from '../../../../src/modules/policy/policy.config.js';

const env = (values: Record<string, string>) => (name: string) => values[name];

describe('resolvePolicyLimits', () => {
  it('uses safe defaults: 10 MB, 100 pages, 20 seconds', () => {
    expect(resolvePolicyLimits(env({}))).toEqual({ maxFileBytes: 10 * 1024 * 1024, maxPages: 100, parseTimeoutMs: 20_000 });
  });

  it('reads the environment variables', () => {
    expect(
      resolvePolicyLimits(env({ POLICY_MAX_FILE_BYTES: '5242880', POLICY_MAX_PAGES: '40', POLICY_PARSE_TIMEOUT_MS: '5000' })),
    ).toEqual({ maxFileBytes: 5_242_880, maxPages: 40, parseTimeoutMs: 5000 });
  });

  it.each([
    ['POLICY_MAX_FILE_BYTES', 'ten'],
    ['POLICY_MAX_FILE_BYTES', '0'],
    ['POLICY_MAX_FILE_BYTES', '-5'],
    ['POLICY_MAX_FILE_BYTES', String(60 * 1024 * 1024)],
    ['POLICY_MAX_PAGES', '1.5'],
    ['POLICY_MAX_PAGES', '100000'],
    ['POLICY_PARSE_TIMEOUT_MS', '999999'],
  ])('refuses %s=%s and names the variable', (name, value) => {
    expect(() => resolvePolicyLimits(env({ [name]: value }))).toThrow(name);
  });
});
