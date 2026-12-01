/**
 * Generates the deterministic half-migrated dataset described in the product spec.
 *
 *   - 50,000 logical records across 2024-01-01 .. 2024-06-30
 *   - 29,500 migrated cleanly (v2 only)
 *   -    500 in flight (v1 original + v2 twin)
 *   - 20,000 untouched v1 originals, 40 of which have an unparseable ts
 *   => 50,500 total documents, 30,000 v2, 20,500 v1
 *
 * Run against a throwaway MongoDB, then dump it:
 *   MONGO_URL=mongodb://127.0.0.1:27018/logvault npx tsx scripts/generate-seed.ts
 */
import { Collection, Document, MongoClient, ObjectId } from 'mongodb';

const SEED = 42;
const TOTAL_LOGICAL = 50_000;
const IN_FLIGHT = 500;
const CLEAN = 29_500;
const UNTOUCHED = 20_000;
const BAD_TS = 40;
const BATCH = 1_000;

const SERVICES = ['billing', 'auth', 'gateway', 'notifier', 'search'];
const MESSAGES = [
  'payment webhook timeout',
  'request completed',
  'cache miss',
  'token refreshed',
  'upstream 502',
  'retry scheduled',
  'connection reset by peer',
  'user session expired',
];
const BAD_TS_VALUES = ['N/A', 'unknown', '', '0000-00-00 00:00:00', 'not-a-date'];

const LEVELS: Record<string, string> = {
  ERR: 'error',
  WRN: 'warn',
  INF: 'info',
  DBG: 'debug',
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function hex(rand: () => number, bytes: number): string {
  let out = '';
  for (let i = 0; i < bytes; i += 1) {
    out += Math.floor(rand() * 256)
      .toString(16)
      .padStart(2, '0');
  }
  return out;
}

function makeObjectId(date: Date, rand: () => number, counter: number): ObjectId {
  const seconds = Math.floor(date.getTime() / 1000)
    .toString(16)
    .padStart(8, '0');
  const random = hex(rand, 5);
  const c = (counter % 0x1000000).toString(16).padStart(6, '0');
  return new ObjectId(seconds + random + c);
}

function pickLevel(rand: () => number): string {
  const r = rand();
  if (r < 0.08) return 'ERR';
  if (r < 0.2) return 'WRN';
  if (r < 0.38) return 'DBG';
  return 'INF';
}

function badTsIndexes(): Set<number> {
  const indexes = new Set<number>();
  for (let b = 0; b < BAD_TS; b += 1) {
    indexes.add(IN_FLIGHT + CLEAN + Math.floor(((b + 0.5) * UNTOUCHED) / BAD_TS));
  }
  return indexes;
}

async function insertInBatches(collection: Collection<Document>, docs: Document[]): Promise<void> {
  for (let i = 0; i < docs.length; i += BATCH) {
    await collection.insertMany(docs.slice(i, i + BATCH), { ordered: true });
  }
}

async function main(): Promise<void> {
  const url = process.env.MONGO_URL ?? 'mongodb://127.0.0.1:27017/logvault';
  const client = new MongoClient(url);
  await client.connect();
  const db = client.db();
  const logs = db.collection('logs');

  await logs.drop().catch(() => undefined);

  const rand = mulberry32(SEED);
  const start = Date.UTC(2024, 0, 1, 0, 0, 0, 0);
  const end = Date.UTC(2024, 5, 30, 23, 59, 59, 999);
  const step = (end - start) / (TOTAL_LOGICAL - 1);
  const badIndexes = badTsIndexes();
  const v2Base = Date.UTC(2024, 6, 3, 12, 0, 0, 0);

  const v1Docs: Document[] = [];
  const v2Docs: Document[] = [];
  let v2Counter = 0;
  let badCursor = 0;

  for (let i = 0; i < TOTAL_LOGICAL; i += 1) {
    const jitter = (rand() - 0.5) * step * 0.8;
    const timestamp = new Date(Math.floor(start + step * i + jitter));
    const lvl = pickLevel(rand);
    const svc = SERVICES[Math.floor(rand() * SERVICES.length)];
    const msg = MESSAGES[Math.floor(rand() * MESSAGES.length)];
    const ctx = { req: hex(rand, 4) };
    const v1Id = makeObjectId(timestamp, rand, i);

    const inFlight = i < IN_FLIGHT;
    const clean = i >= IN_FLIGHT && i < IN_FLIGHT + CLEAN;
    const untouched = i >= IN_FLIGHT + CLEAN;

    if (clean || inFlight) {
      const v2Id = makeObjectId(new Date(v2Base + v2Counter * 1000), rand, v2Counter);
      v2Counter += 1;
      v2Docs.push({
        _id: v2Id,
        schemaVersion: 2,
        legacyId: v1Id,
        timestamp,
        level: LEVELS[lvl],
        message: msg,
        service: svc,
        meta: ctx,
      });
    }

    if (inFlight || untouched) {
      const bad = untouched && badIndexes.has(i);
      const ts = bad ? BAD_TS_VALUES[badCursor++ % BAD_TS_VALUES.length] : timestamp.toISOString();
      v1Docs.push({ _id: v1Id, ts, lvl, msg, svc, ctx });
    }
  }

  await insertInBatches(logs, v2Docs);
  await insertInBatches(logs, v1Docs);

  await logs.createIndex({ timestamp: -1 });
  await logs.createIndex({ service: 1, timestamp: -1 });
  await logs.createIndex({ legacyId: 1 }, { unique: true, sparse: true });

  const total = await logs.countDocuments({});
  const v2 = await logs.countDocuments({ schemaVersion: 2 });
  const v1 = await logs.countDocuments({ schemaVersion: { $exists: false } });
  const badTs = await logs.countDocuments({
    schemaVersion: { $exists: false },
    ts: { $not: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/ },
  });

  console.log('seed: inserted total=' + total + ' v2=' + v2 + ' v1=' + v1 + ' badTs=' + badTs);
  if (total !== 50_500 || v2 !== 30_000 || v1 !== 20_500 || badTs !== 40) {
    throw new Error('seed: counts do not match the spec');
  }

  await client.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
