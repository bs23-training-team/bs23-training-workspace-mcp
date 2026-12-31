import { validateEnv } from '../../../src/config/env.validation.js';

describe('validateEnv', () => {
  it('accepts a config with DATABASE_URL', () => {
    const config = { DATABASE_URL: 'postgresql://u:p@localhost:5433/db' };
    expect(validateEnv(config)).toBe(config);
  });

  it('rejects a missing or empty DATABASE_URL with a helpful message', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ DATABASE_URL: '  ' })).toThrow(/\.env\.example/);
  });

  describe('NODE_ENV with a hosted database', () => {
    const hosted = 'postgresql://u:p@db.example.com:5432/app';

    it('refuses to start when NODE_ENV is unset or empty and the database is not local, naming variables only', () => {
      for (const config of [{ DATABASE_URL: hosted }, { DATABASE_URL: hosted, NODE_ENV: '' }, { DATABASE_URL: hosted, NODE_ENV: '  ' }]) {
        expect(() => validateEnv(config)).toThrow(/NODE_ENV is not set/);
        expect(() => validateEnv(config)).not.toThrow(/db\.example\.com|u:p/);
      }
    });

    it('starts when NODE_ENV is set, whatever the database', () => {
      expect(validateEnv({ DATABASE_URL: hosted, NODE_ENV: 'production' })).toBeTruthy();
    });

    it('starts without NODE_ENV when the database is localhost, 127.0.0.1, ::1 or the docker host', () => {
      for (const host of ['localhost:5433', '127.0.0.1:5432', '[::1]:5432', 'host.docker.internal:5432']) {
        expect(validateEnv({ DATABASE_URL: `postgresql://u:p@${host}/db` })).toBeTruthy();
      }
    });
  });
});
