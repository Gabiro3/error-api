const logs = db.getSiblingDB('logvault').logs;

// --- MAJOR DECISIONS: uncomment each block as you explain how it works ---

// Decision 1 (Safety count guard): abort unless the dataset matches the exact 50,500 measured in Compass.
// if (logs.countDocuments({}) !== 50500) throw new Error('Unmeasured dataset');

// Decision 2 (Scoped twin removal): delete only v1 originals that already have a verified v2 twin.
// const twins = logs.distinct('legacyId', { schemaVersion: 2 });
// const del = logs.deleteMany({ _id: { $in: twins }, schemaVersion: { $exists: false } });

// Decision 3 (In-place v1 -> v2 conversion): strict level $switch + ObjectId fallback with provenance.
const conv = logs.updateMany({ schemaVersion: { $exists: false } }, [
  // 3a. Map v1 fields to v2; parse ts safely (onError: null); omit $switch default so unknown levels abort.
  // {
  //   $set: {
  //     schemaVersion: 2,
  //     legacyId: '$_id',
  //     timestamp: { $dateFromString: { dateString: '$ts', onError: null, onNull: null } },
  //     level: {
  //       $switch: {
  //         branches: [
  //           { case: { $eq: ['$lvl', 'ERR'] }, then: 'error' },
  //           { case: { $eq: ['$lvl', 'WRN'] }, then: 'warn' },
  //           { case: { $eq: ['$lvl', 'INF'] }, then: 'info' },
  //           { case: { $eq: ['$lvl', 'DBG'] }, then: 'debug' },
  //         ],
  //       },
  //     },
  //     message: '$msg',
  //     service: '$svc',
  //     meta: { $ifNull: ['$ctx', {}] },
  //   },
  // },

  // 3b. Record timestamp provenance and keep bad raw ts in meta.legacyTs before falling back to ObjectId time.
  // {
  //   $set: {
  //     'meta.timestampSource': { $cond: [{ $eq: ['$timestamp', null] }, 'objectid-fallback', 'original'] },
  //     'meta.legacyTs': { $cond: [{ $eq: ['$timestamp', null] }, '$ts', '$$REMOVE'] },
  //     timestamp: { $ifNull: ['$timestamp', { $toDate: '$_id' }] },
  //   },
  // },

  // 3c. Remove legacy v1 fields so every document shares the single v2 schema.
  // { $unset: ['ts', 'lvl', 'msg', 'svc', 'ctx'] },
]);

print(`Twins removed: ${del.deletedCount}, Converted: ${conv.modifiedCount}`);
