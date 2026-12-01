import { MongoClient } from 'mongodb';

async function main(): Promise<number> {
  const url = process.env.MONGO_URL ?? 'mongodb://mongo:27017/logvault';
  const min = Number(process.env.GATE_MIN_RECORDS ?? '0');
  const client = new MongoClient(url, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
  } catch (e) {
    console.error('GATE ERROR cannot connect: ' + (e as Error).message);
    return 2;
  }
  const logs = client.db().collection('logs');
  const total = await logs.countDocuments({});
  const legacy = await logs.countDocuments({ schemaVersion: { $ne: 2 } });
  const badTs = await logs.countDocuments({ timestamp: { $not: { $type: 'date' } } });
  const dups = await logs
    .aggregate([
      { $match: { legacyId: { $exists: true } } },
      { $group: { _id: '$legacyId', n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
      { $count: 'dups' },
    ])
    .toArray();
  const indexes = await logs.indexes();
  const hasIdx = indexes.some((i) => i.name === 'legacyId_1' && i.unique === true);

  const results = [
    { id: 'C1', ok: total >= min, text: 'record floor: ' + total + ' >= ' + min },
    { id: 'C2', ok: legacy === 0, text: 'documents not schemaVersion 2: ' + legacy + ' (expected 0)' },
    { id: 'C3', ok: badTs === 0, text: 'timestamp not a Date: ' + badTs + ' (expected 0)' },
    { id: 'C4', ok: (dups[0]?.dups ?? 0) === 0, text: 'duplicate legacyId groups: ' + (dups[0]?.dups ?? 0) },
    { id: 'C5', ok: hasIdx, text: 'unique legacyId index present: ' + hasIdx },
  ];
  for (const r of results) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.id + ' ' + r.text);
  await client.close();
  return results.every((r) => r.ok) ? 0 : 1;
}

main().then((code) => process.exit(code));
