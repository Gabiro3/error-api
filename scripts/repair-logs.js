// WIP draft: "quick fix" pasted from chat.
// Deletes every non-v2 document, then re-run the migration.
// NOTE: this has not been reviewed. Do not run against the real dataset.
const logs = db.getSiblingDB('logvault').logs;

print('before: ' + logs.countDocuments({}));
const del = logs.deleteMany({ schemaVersion: { $exists: false } });
print('deleted: ' + del.deletedCount);
print('after: ' + logs.countDocuments({}));
