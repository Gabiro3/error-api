import { Db, ObjectId } from 'mongodb';
import { LogV1 } from '../models/log.v1';
import { LEVELS, LogV2 } from '../models/log.v2';

const BATCH = 500;

export async function up(db: Db) {
  const logs = db.collection('logs');
  await logs.createIndex({ legacyId: 1 }, { unique: true, sparse: true });
  for (;;) {
    const batch = (await logs
      .find({ schemaVersion: { $exists: false } })
      .sort({ _id: 1 })
      .limit(BATCH)
      .toArray()) as unknown as Array<LogV1 & { _id: ObjectId }>;
    if (batch.length === 0) break;
    const converted = batch.map(toV2);
    await logs.insertMany(converted);
    // the last run was killed here: copies inserted, originals not yet deleted
    await logs.deleteMany({ _id: { $in: batch.map((d) => d._id) } });
  }
}

function toV2(d: LogV1): LogV2 {
  if (Number.isNaN(Date.parse(d.ts))) throw new Error('Invalid ts on ' + d._id);
  return {
    schemaVersion: 2,
    legacyId: d._id,
    timestamp: new Date(d.ts),
    level: LEVELS[d.lvl],
    message: d.msg,
    service: d.svc,
    meta: d.ctx ?? {},
  };
}
