// In-memory stand-in for the parts of PrismaService that the attendance module uses.
// Test support only. It honours `where` (equality, in, gte, lte, OR), `select`, `orderBy` and `take`,
// so a query that forgets `select` or `workspaceId` shows up in the tests.

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Args = { where?: Row; select?: Row; orderBy?: Row; take?: number };

const dkey = (d: Date): string => d.toISOString().slice(0, 10);
const norm = (v: unknown): unknown => (v instanceof Date ? v.getTime() : v);
const eq = (a: unknown, b: unknown): boolean => norm(a) === norm(b);

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Row[]).some((w) => matches(row, w));
    const val = row[k];
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      let ok = true;
      if ('in' in v) ok &&= (v.in as unknown[]).some((x) => eq(x, val));
      if ('gte' in v) ok &&= val != null && (norm(val) as number) >= (norm(v.gte) as number);
      if ('lte' in v) ok &&= val != null && (norm(val) as number) <= (norm(v.lte) as number);
      return ok;
    }
    return eq(val, v);
  });
}

function query(rows: Row[], { where, select, orderBy, take }: Args): Row[] {
  let out = rows.filter((r) => matches(r, where));
  if (orderBy) {
    const [[key, dir]] = Object.entries(orderBy) as [[string, 'asc' | 'desc']];
    out = [...out].sort((a, b) => {
      const x = norm(a[key]) as number | string;
      const y = norm(b[key]) as number | string;
      const c = x < y ? -1 : x > y ? 1 : 0;
      return dir === 'desc' ? -c : c;
    });
  }
  if (take !== undefined) out = out.slice(0, take);
  return out.map((r) =>
    select ? Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, r[k]])) : { ...r },
  );
}

export function createFakePrisma() {
  let seq = 0;
  const id = (): string => `id-${++seq}`;
  const db = {
    users: [] as Row[],
    mappings: [] as Row[],
    attendance: [] as Row[],
    holidays: [] as Row[],
    syncRuns: [] as Row[],
    leave: [] as Row[],
    pms: [] as Row[],
    leaveDecisions: [] as Row[],
    reconRequests: [] as Row[],
    reconDates: [] as Row[],
    dsCells: [] as Row[],
  };
  // Strictly increasing creation time, so orderBy createdAt is deterministic in tests.
  const stamp = (): Date => new Date(Date.UTC(2026, 10, 1) + seq * 60_000);
  const writer = (rows: Row[], defaults: () => Row) => ({
    create: async ({ data, select }: { data: Row; select?: Row }) => {
      const { reconciliationDates, ...rest } = data;
      const row = { id: id(), createdAt: stamp(), ...defaults(), ...rest };
      rows.push(row);
      if (reconciliationDates?.create) {
        for (const d of reconciliationDates.create as Row[]) db.reconDates.push({ id: id(), requestId: row['id'], ...d });
      }
      return select ? query([row], { select })[0] : { ...row };
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    },
  });

  const reader = (rows: Row[]) => ({
    findMany: async (args: Args = {}) => query(rows, args),
    findFirst: async (args: Args = {}) => query(rows, { ...args, take: 1 })[0] ?? null,
  });

  const prisma = {
    syncRun: {
      ...reader(db.syncRuns),
      create: async ({ data }: { data: Row }) => {
        const row = { id: id(), status: 'RUNNING', recordsSynced: 0, error: null, finishedAt: null, startedAt: new Date(), ...data };
        db.syncRuns.push(row);
        return row;
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const row = db.syncRuns.find((r) => r['id'] === where['id'])!;
        Object.assign(row, data);
        return row;
      },
    },
    user: reader(db.users),
    leaveRequest: { ...reader(db.leave), ...writer(db.leave, () => ({ status: 'PENDING' })) },
    leaveDecision: { ...reader(db.leaveDecisions), ...writer(db.leaveDecisions, () => ({ decidedAt: stamp() })) },
    pm: reader(db.pms),
    reconciliationRequest: { ...reader(db.reconRequests), ...writer(db.reconRequests, () => ({ status: 'OPEN', resolvedById: null, resolvedAt: null })) },
    reconciliationDate: reader(db.reconDates),
    dsSheetCell: reader(db.dsCells),
    identityMapping: {
      ...reader(db.mappings),
      create: async ({ data }: { data: Row }) => {
        const row = { id: id(), ...data };
        db.mappings.push(row);
        return row;
      },
    },
    attendance: {
      ...reader(db.attendance),
      create: async ({ data }: { data: Row }) => {
        const created = { id: id(), syncedAt: null, ...data };
        db.attendance.push(created);
        return created;
      },
      upsert: async ({ where, update, create }: { where: Row; update: Row; create: Row }) => {
        const key = where['userId_date'];
        const row = db.attendance.find((r) => r['userId'] === key.userId && dkey(r['date']) === dkey(key.date));
        if (row) return Object.assign(row, update);
        const created = { id: id(), enteredById: null, ...create };
        db.attendance.push(created);
        return created;
      },
    },
    publicHoliday: {
      ...reader(db.holidays),
      upsert: async ({ where, update, create }: { where: Row; update: Row; create: Row }) => {
        const key = where['workspaceId_date'];
        const row = db.holidays.find((r) => r['workspaceId'] === key.workspaceId && dkey(r['date']) === dkey(key.date));
        if (row) return Object.assign(row, update);
        const created = { id: id(), ...create };
        db.holidays.push(created);
        return created;
      },
    },
  };
  // Interactive transaction: no rollback in the fake. Tests only need the code path to run.
  (prisma as Record<string, unknown>)['$transaction'] = async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma);
  return { prisma: prisma as typeof prisma & { $transaction: <T>(fn: (tx: typeof prisma) => Promise<T>) => Promise<T> }, db };
}
