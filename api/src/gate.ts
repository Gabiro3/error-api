import { MongoClient, Collection } from 'mongodb';

type Outcome = { ok: boolean; value: number; expected: string };
type Check = { id: string; name: string; run: (logs: Collection) => Promise<Outcome> };

const MIN = Number(process.env.GATE_MIN_RECORDS ?? '0');

const checks: Check[] = [
  { id: 'C1', name: 'record floor', run: async (l) => { const n = await l.countDocuments({}); return { ok: n >= MIN, value: n, expected: '>= ' + MIN }; } },
  { id: 'C2', name: 'documents not schemaVersion 2', run: async (l) => { const n = await l.countDocuments({ schemaVersion: { $ne: 2 } }); return { ok: n === 0, value: n, expected: '0' }; } },
  { id: 'C3', name: 'timestamp not a Date', run: async (l) => { const n = await l.countDocuments({ timestamp: { $not: { $type: 'date' } } }); return { ok: n === 0, value: n, expected: '0' }; } },
  { id: 'C4', name: 'duplicate legacyId groups', run: async (l) => { const r = await l.aggregate([ { $match: { legacyId: { $exists: true } } }, { $group: { _id: '$legacyId', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $count: 'dups' } ]).toArray(); const n = r[0]?.dups ?? 0; return { ok: n === 0, value: n, expected: '0' }; } },
  { id: 'C5', name: 'unique legacyId index present', run: async (l) => { const idx = await l.indexes(); const has = idx.some((i) => i.name === 'legacyId_1' && i.unique === true); return { ok: has, value: has ? 1 : 0, expected: '1' }; } },
];

async function main(): Promise<number> {
  const client = new MongoClient(process.env.MONGO_URL ?? 'mongodb://mongo:27017/logvault', { serverSelectionTimeoutMS: 5000 });
  try { await client.connect(); } catch (e) { console.error('GATE ERROR cannot connect: ' + (e as Error).message); return 2; }
  const logs = client.db().collection('logs');
  const out: Record<string, Outcome> = {};
  for (const c of checks) {
    const r = await c.run(logs);
    out[c.id] = r;
    console.log((r.ok ? 'PASS ' : 'FAIL ') + c.id + ' ' + c.name + ': ' + r.value + ' (expected ' + r.expected + ')');
  }
  const failed = Object.values(out).filter((r) => !r.ok).length;
  console.log('GATE_SUMMARY ' + JSON.stringify({ at: new Date().toISOString(), failed, results: out }));
  await client.close();
  return failed === 0 ? 0 : 1;
}

main().then((code) => process.exit(code));