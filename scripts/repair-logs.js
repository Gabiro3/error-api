const logs = db.getSiblingDB('logvault').logs;

const before = logs.countDocuments({});
if (before !== 50500) throw new Error('Unexpected starting count ' + before + ', re-measure first');

const twinIds = logs.distinct('legacyId', { schemaVersion: 2 });
const del = logs.deleteMany({ _id: { $in: twinIds }, schemaVersion: { $exists: false } });
print('twins removed: ' + del.deletedCount);
if (del.deletedCount !== 500) throw new Error('Expected 500 twins, got ' + del.deletedCount);

const conv = logs.updateMany({ schemaVersion: { $exists: false } }, [
  { $set: {
      schemaVersion: 2,
      legacyId: '$_id',
      timestamp: { $dateFromString: { dateString: '$ts', onError: null, onNull: null } },
      level: { $switch: { branches: [
        { case: { $eq: ['$lvl', 'ERR'] }, then: 'error' },
        { case: { $eq: ['$lvl', 'WRN'] }, then: 'warn' },
        { case: { $eq: ['$lvl', 'INF'] }, then: 'info' },
        { case: { $eq: ['$lvl', 'DBG'] }, then: 'debug' } ] } },
      message: '$msg',
      service: '$svc',
      meta: { $ifNull: ['$ctx', {}] } } },
  { $set: {
      'meta.timestampSource': { $cond: [{ $eq: ['$timestamp', null] }, 'objectid-fallback', 'original'] },
      'meta.legacyTs': { $cond: [{ $eq: ['$timestamp', null] }, '$ts', '$$REMOVE'] } } },
  { $set: { timestamp: { $ifNull: ['$timestamp', { $toDate: '$_id' }] } } },
  { $unset: ['ts', 'lvl', 'msg', 'svc', 'ctx'] },
]);
print('converted: ' + conv.modifiedCount);
if (conv.modifiedCount !== 20000) throw new Error('Expected 20000 conversions, got ' + conv.modifiedCount);

const after = logs.countDocuments({});
const left = logs.countDocuments({ schemaVersion: { $ne: 2 } });
const fallback = logs.countDocuments({ 'meta.timestampSource': 'objectid-fallback' });
print('before=' + before + ' after=' + after + ' legacyLeft=' + left + ' fallbackTimestamps=' + fallback);
if (after !== 50000 || left !== 0 || fallback !== 40) throw new Error('Reconciliation failed');

db.getSiblingDB('logvault').ops_reports.insertOne({ kind: 'logs-v2-repair', at: new Date(), before, twinsRemoved: del.deletedCount, converted: conv.modifiedCount, fallbackTimestamps: fallback, after });