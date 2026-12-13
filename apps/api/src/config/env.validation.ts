// Fails fast at startup when a required environment variable is missing,
// instead of failing later with a confusing database error.
import { isLocalDatabaseUrl } from './local-database.js';

const REQUIRED = ['DATABASE_URL'] as const;

export function validateEnv(config: Record<string, unknown>): Record<string, unknown> {
  const missing = REQUIRED.filter((key) => {
    const value = config[key];
    return typeof value !== 'string' || value.trim() === '';
  });

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(', ')}. ` +
        'For local development copy apps/api/.env.example to apps/api/.env.',
    );
  }

  // A hosted database with NODE_ENV unset would run with development defaults (dummy ERP, dev data).
  const nodeEnv = config['NODE_ENV'];
  const nodeEnvUnset = typeof nodeEnv !== 'string' || nodeEnv.trim() === '';
  if (nodeEnvUnset && !isLocalDatabaseUrl(String(config['DATABASE_URL']))) {
    throw new Error(
      'NODE_ENV is not set. Set NODE_ENV (production for a hosted deploy): DATABASE_URL does not point to a local database.',
    );
  }

  return config;
}
