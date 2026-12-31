import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PrismaService } from '../../../../src/prisma/prisma.service.js';
import type { AuthUserPayload } from '../../../../src/modules/identity/types.js';
import {
  DAY_MS,
  LAST_USED_THROTTLE_MS,
  generateMcpToken,
  hashMcpToken,
  looksLikeMcpToken,
  mcpTokenDisplayPrefix,
  mcpTokenStatus,
  parseCreateMcpToken,
} from '../../../../src/modules/mcp-tokens/mcp-token.js';
import { McpTokensService } from '../../../../src/modules/mcp-tokens/mcp-tokens.service.js';

const actor: AuthUserPayload = { sub: 'PM1', sid: 's', workspaceId: 'W1', role: 'PM' };

describe('MCP token helpers', () => {
  it('makes bs23mcp_ + 43 base64url characters, never the same twice', () => {
    const a = generateMcpToken();
    expect(a).toMatch(/^bs23mcp_[A-Za-z0-9_-]{43}$/);
    expect(looksLikeMcpToken(a)).toBe(true);
    expect(generateMcpToken()).not.toBe(a);
  });

  it('hashes with sha256 hex and keeps a 12 character prefix', () => {
    const token = generateMcpToken();
    expect(hashMcpToken(token)).toBe(createHash('sha256').update(token).digest('hex'));
    expect(hashMcpToken(token)).toHaveLength(64);
    expect(hashMcpToken(token)).not.toContain(token);
    expect(mcpTokenDisplayPrefix(token)).toBe(token.slice(0, 12));
    expect(mcpTokenDisplayPrefix(token)).toHaveLength(12);
  });

  it.each(['', 'bs23mcp_short', 'other_' + 'a'.repeat(43), 'bs23mcp_' + 'a'.repeat(44), 'bs23mcp_' + '!'.repeat(43)])(
    'rejects the shape %j',
    (value) => expect(looksLikeMcpToken(value)).toBe(false),
  );

  it('reports revoked before expired before active', () => {
    const now = new Date('2026-01-10T00:00:00Z');
    const future = new Date('2026-01-11T00:00:00Z');
    const past = new Date('2026-01-09T00:00:00Z');
    expect(mcpTokenStatus({ revokedAt: past, expiresAt: past }, now)).toBe('revoked');
    expect(mcpTokenStatus({ revokedAt: null, expiresAt: past }, now)).toBe('expired');
    expect(mcpTokenStatus({ revokedAt: null, expiresAt: now }, now)).toBe('expired');
    expect(mcpTokenStatus({ revokedAt: null, expiresAt: future }, now)).toBe('active');
  });
});

describe('parseCreateMcpToken', () => {
  it('trims the name and defaults to 30 days', () => {
    expect(parseCreateMcpToken({ name: '  laptop  ' })).toEqual({ name: 'laptop', expiresInDays: 30 });
  });

  it.each([1, 30])('accepts %i days', (days) => {
    expect(parseCreateMcpToken({ name: 'x', expiresInDays: days }).expiresInDays).toBe(days);
  });

  it.each([0, 31, -1, 1.5, '7', null, Number.NaN])('rejects expiresInDays %j', (days) => {
    expect(() => parseCreateMcpToken({ name: 'x', expiresInDays: days })).toThrow(BadRequestException);
  });

  it.each([undefined, null, [], 'x', {}, { name: '' }, { name: '   ' }, { name: 5 }, { name: 'a'.repeat(61) }])(
    'rejects the body %j',
    (body) => expect(() => parseCreateMcpToken(body)).toThrow(BadRequestException),
  );

  it('accepts a 60 character name', () => {
    expect(parseCreateMcpToken({ name: 'a'.repeat(60) }).name).toHaveLength(60);
  });
});

function makeService() {
  const mcpToken = {
    count: vi.fn(),
    create: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
  };
  const tx = { mcpToken, $executeRaw: vi.fn().mockResolvedValue(1) };
  const prisma = {
    mcpToken,
    $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => work(tx)),
  };
  return { mcpToken, tx, service: new McpTokensService(prisma as unknown as PrismaService) };
}

const row = (changes: Record<string, unknown> = {}) => ({
  id: 'T1',
  name: 'laptop',
  tokenPrefix: 'bs23mcp_abcd',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  expiresAt: new Date(Date.now() + DAY_MS),
  lastUsedAt: null,
  revokedAt: null,
  ...changes,
});

describe('McpTokensService.create', () => {
  it('stores only the hash and prefix, returns the plaintext once', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.count.mockResolvedValue(0);
    mcpToken.create.mockImplementation(async ({ data }) => row({ name: data.name, tokenPrefix: data.tokenPrefix }));

    const result = await service.create(actor, { name: 'laptop', expiresInDays: 7 });

    const { data } = mcpToken.create.mock.calls[0][0];
    expect(result.token).toMatch(/^bs23mcp_/);
    expect(data.tokenHash).toBe(hashMcpToken(result.token));
    expect(data.tokenPrefix).toBe(result.token.slice(0, 12));
    expect(JSON.stringify(data)).not.toContain(result.token);
    expect(data).toMatchObject({ workspaceId: 'W1', pmId: 'PM1', name: 'laptop' });
    const days = (data.expiresAt.getTime() - Date.now()) / DAY_MS;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
    expect(result).not.toHaveProperty('tokenHash');
  });

  it('allows the fifth active token and refuses the sixth', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.create.mockResolvedValue(row());
    mcpToken.count.mockResolvedValue(4);
    await expect(service.create(actor, { name: 'a' })).resolves.toBeDefined();
    mcpToken.count.mockResolvedValue(5);
    await expect(service.create(actor, { name: 'a' })).rejects.toThrow(ConflictException);
  });

  it('counts only this PM\'s tokens that are not revoked and not expired', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.count.mockResolvedValue(0);
    mcpToken.create.mockResolvedValue(row());
    await service.create(actor, { name: 'a' });
    const { where } = mcpToken.count.mock.calls[0][0];
    expect(where).toMatchObject({ pmId: 'PM1', workspaceId: 'W1', revokedAt: null });
    expect(where.expiresAt.gt).toBeInstanceOf(Date);
  });

  it('takes a per-PM lock inside the transaction', async () => {
    const { mcpToken, tx, service } = makeService();
    mcpToken.count.mockResolvedValue(0);
    mcpToken.create.mockResolvedValue(row());
    await service.create(actor, { name: 'a' });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
  });
});

describe('McpTokensService.list and revoke', () => {
  it('lists only the caller\'s tokens, with a status and no hash', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.findMany.mockResolvedValue([
      row({ id: 'A' }),
      row({ id: 'B', expiresAt: new Date(Date.now() - 1000) }),
      row({ id: 'C', revokedAt: new Date() }),
    ]);
    const list = await service.list(actor);
    expect(mcpToken.findMany.mock.calls[0][0].where).toEqual({ pmId: 'PM1', workspaceId: 'W1' });
    expect(list.map((item) => item.status)).toEqual(['active', 'expired', 'revoked']);
    expect(JSON.stringify(list)).not.toMatch(/tokenHash|"token"/);
  });

  it('revoke deletes the row, only with pmId and workspaceId in the where, and answers the token as revoked', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.findFirst.mockResolvedValue(row());
    const result = await service.revoke(actor, 'T1');
    expect(mcpToken.deleteMany).toHaveBeenCalledWith({ where: { id: 'T1', pmId: 'PM1', workspaceId: 'W1' } });
    expect(result.status).toBe('revoked');
    expect(result.revokedAt).not.toBeNull();
  });

  it('answers not found for a token that is not the caller\'s, or that is already gone, and deletes nothing', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.findFirst.mockResolvedValue(null);
    await expect(service.revoke(actor, 'OTHERS')).rejects.toThrow(NotFoundException);
    expect(mcpToken.findFirst.mock.calls[0][0].where).toEqual({ id: 'OTHERS', pmId: 'PM1', workspaceId: 'W1' });
    expect(mcpToken.deleteMany).not.toHaveBeenCalled();
  });

  it('list and create delete the caller\'s expired tokens and tokens revoked by the old code, first, and nobody else\'s', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.findMany.mockResolvedValue([]);
    await service.list(actor);
    mcpToken.count.mockResolvedValue(0);
    mcpToken.create.mockResolvedValue(row());
    await service.create(actor, { name: 'a' });
    expect(mcpToken.deleteMany).toHaveBeenCalledTimes(2);
    for (const [call] of mcpToken.deleteMany.mock.calls) {
      expect(call.where).toMatchObject({ pmId: 'PM1', workspaceId: 'W1' });
      expect(call.where.OR).toEqual([{ expiresAt: { lte: expect.any(Date) } }, { revokedAt: { not: null } }]);
    }
  });
});

describe('McpTokensService.authenticate', () => {
  const token = generateMcpToken();
  const stored = (changes: Record<string, unknown> = {}) => ({
    id: 'T1',
    pmId: 'PM1',
    workspaceId: 'W1',
    expiresAt: new Date(Date.now() + DAY_MS),
    revokedAt: null,
    pm: { workspaceId: 'W1' },
    ...changes,
  });

  it('accepts a valid token and looks it up by hash', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.findUnique.mockResolvedValue(stored());
    mcpToken.updateMany.mockResolvedValue({ count: 1 });
    await expect(service.authenticate(token)).resolves.toEqual({ tokenId: 'T1', pmId: 'PM1', workspaceId: 'W1' });
    expect(mcpToken.findUnique.mock.calls[0][0].where).toEqual({ tokenHash: hashMcpToken(token) });
  });

  it('refuses a wrong-shaped token without touching the database', async () => {
    const { mcpToken, service } = makeService();
    await expect(service.authenticate('nope')).resolves.toBeNull();
    await expect(service.authenticate('')).resolves.toBeNull();
    expect(mcpToken.findUnique).not.toHaveBeenCalled();
  });

  it('refuses an unknown token', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.findUnique.mockResolvedValue(null);
    await expect(service.authenticate(token)).resolves.toBeNull();
    expect(mcpToken.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a revoked token', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.findUnique.mockResolvedValue(stored({ revokedAt: new Date() }));
    await expect(service.authenticate(token)).resolves.toBeNull();
    expect(mcpToken.updateMany).not.toHaveBeenCalled();
  });

  it('refuses an expired token', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.findUnique.mockResolvedValue(stored({ expiresAt: new Date(Date.now() - 1) }));
    await expect(service.authenticate(token)).resolves.toBeNull();
  });

  it('refuses a token whose PM moved to another workspace', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.findUnique.mockResolvedValue(stored({ pm: { workspaceId: 'W2' } }));
    await expect(service.authenticate(token)).resolves.toBeNull();
    expect(mcpToken.updateMany).not.toHaveBeenCalled();
  });

  it('writes lastUsedAt only when it is empty or older than a minute', async () => {
    const { mcpToken, service } = makeService();
    mcpToken.findUnique.mockResolvedValue(stored());
    mcpToken.updateMany.mockResolvedValue({ count: 0 });
    const before = Date.now();
    await service.authenticate(token);
    const { where, data } = mcpToken.updateMany.mock.calls[0][0];
    expect(where.id).toBe('T1');
    expect(where.OR).toHaveLength(2);
    expect(where.OR[0]).toEqual({ lastUsedAt: null });
    const cutoff: Date = where.OR[1].lastUsedAt.lt;
    expect(before - cutoff.getTime()).toBeGreaterThanOrEqual(LAST_USED_THROTTLE_MS - 5);
    expect(before - cutoff.getTime()).toBeLessThan(LAST_USED_THROTTLE_MS + 1000);
    expect(data.lastUsedAt).toBeInstanceOf(Date);
  });
});
