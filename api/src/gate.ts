import { MongoClient } from 'mongodb';

async function main() {
  const min = Number(process.env.GATE_MIN_RECORDS ?? '50000');
  const client = new MongoClient(process.env.MONGO_URL ?? 'mongodb://mongo:27017/logvault', {
    serverSelectionTimeoutMS: 5000,
  });
  await client.connect();
  const logs = client.db().collection('logs');

  let total = 0;
  let legacy = 0;
  let badTs = 0;
  let dups = 0;
  let hasIndex = false;
  let ok = false;

  // --- MAJOR DECISIONS: uncomment each block as you explain how it works ---

  // Decision 1 (Record floor >= min, not ===): shipper keeps writing, so exact equality would break later.
  // total = await logs.countDocuments({});

  // Decision 2 (Schema shape): count alone passes on 50,500 mixed docs; verify no legacy docs remain.
  // legacy = await logs.countDocuments({ schemaVersion: { $ne: 2 } });

  // Decision 3 (Timestamp type): non-Date strings pass counts but break dashboard date-range queries.
  // badTs = await logs.countDocuments({ timestamp: { $not: { $type: 'date' } } });

  // Decision 4 (Duplicate legacyId groups): verify uniqueness in the data itself, not just the index.
  // const dup = await logs.aggregate([
  //   { $match: { legacyId: { $exists: true } } },
  //   { $group: { _id: '$legacyId', n: { $sum: 1 } } },
  //   { $match: { n: { $gt: 1 } } },
  //   { $count: 'g' },
  // ]).toArray();
  // dups = dup[0]?.g ?? 0;

  // Decision 5 (Unique index present): restored databases can have valid docs while missing the constraint.
  // const idx = await logs.listIndexes().toArray();
  // hasIndex = idx.some((i) => i.name === 'legacyId_1' && i.unique === true);

  // Decision 6 (Fail-closed gate): pass (exit 0) only when all five invariants hold; otherwise fail (exit 1).
  // ok = total >= min && legacy === 0 && badTs === 0 && dups === 0 && hasIndex;

  console.log(`GATE RESULT: total=${total}, legacy=${legacy}, badTs=${badTs}, dups=${dups}, index=${hasIndex}`);
  await client.close();
  process.exit(ok ? 0 : 1);
}

main().catch(() => process.exit(2));
