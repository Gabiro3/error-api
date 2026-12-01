# LogVault API: Product Spec (Brownfield Repo)

Stack: TypeScript, Node 20, MongoDB 7, Docker Compose. Purpose: a reproducible, deliberately broken repo for the task "Stabilize a crash-looping logging service". Every number below is deterministic, so what you see on camera matches this document.

## 1. Product purpose and scope

LogVault is an internal log-ingestion API. Application teams ship log records to it over HTTP, and other teams query those records by service, level and time range. Several teams rely on the history, so **no record may be lost**.

The repo is brownfield on purpose. It worked until a schema migration (v1 to v2) was killed halfway, and a stale container from an older deployment is still running. Fixing one fault exposes the next. Out of scope: authentication, a UI, horizontal scaling, retention policies.

## 2. Architecture

| Service | Role | Source | Host port | Depends on |
| --- | --- | --- | --- | --- |
| mongo | Log storage, seeded on first start | mongo:7.0 | 127.0.0.1:27017 (for Compass) | none |
| api | Express API, runs `npm run migrate` on every boot | ./api | 3000 | mongo |
| log-shipper | Posts 5 sample records every 10 s to the API | ./shipper | none | api |
| schema-gate | One-shot startup gate (you add this on camera) | ./api image, different entrypoint | none | mongo healthy |
| logvault-api-legacy | Orphan stand-in for the old v1.4 API, started by hand | nginx:1.27-alpine | 3000 (maps to 80 inside) | not in compose |

## 3. Data model

Database `logvault`, collection `logs`.

**v1 (legacy) document**

```js
{ _id: ObjectId('65a1...'), ts: '2024-03-11T09:14:22.481Z', lvl: 'ERR', msg: 'payment webhook timeout', svc: 'billing', ctx: { req: 'a91f' } }
```

**v2 (current) document**

```js
{ _id: ObjectId('66b2...'), schemaVersion: 2, legacyId: ObjectId('65a1...'), timestamp: ISODate('2024-03-11T09:14:22.481Z'), level: 'error', message: 'payment webhook timeout', service: 'billing', meta: { req: 'a91f' } }
```

| v1 field | v2 field | Rule |
| --- | --- | --- |
| ts (string) | timestamp (Date) | Parse ISO-8601. Invalid values are a data defect. |
| lvl | level | ERR to error, WRN to warn, INF to info, DBG to debug. Anything else must fail loudly. |
| msg | message | Copy. |
| svc | service | Copy. |
| ctx | meta | Copy, default to an empty object. |
| (none) | schemaVersion | Always 2. |
| \_id of the original | legacyId | Links a v2 record back to its v1 origin. |

Indexes in the target state: `{ timestamp: -1 }`, `{ service: 1, timestamp: -1 }`, and `{ legacyId: 1 }` unique and sparse.

## 4. API surface

| Method and path | Behavior |
| --- | --- |
| POST /logs | Insert one v2 record (validated). |
| GET /logs?service=&level=&from=&to=&limit= | Query v2 records, newest first. |
| GET /health | Liveness only. Returns 200 if the process is up. |
| GET /ready | 200 only if MongoDB answers a ping. |
| GET /stats | Returns total, schemaV2, legacy, latestTimestamp. Used for the final proof. |

## 5. Repo layout

```text
logvault/
  docker-compose.yml
  INCIDENT.md
  README.md                  (stale on purpose)
  api/
    Dockerfile               (node:20-alpine, builds with tsc)
    entrypoint.sh            (runs migrate, then exec of the CMD)
    package.json  tsconfig.json
    src/
      server.ts  config.ts  db.ts
      routes/logs.ts  routes/health.ts  routes/stats.ts
      models/log.v1.ts  models/log.v2.ts
      migrations/002-logs-v2.ts
      legacy/csv-export.ts   (dead code, a distractor)
  shipper/  Dockerfile  ship.js
  scripts/
    generate-seed.ts
    repair-logs.js           (a colleague's unsafe draft, see section 7)
  seed/
    logvault-half-migrated.archive.gz
    10-restore.sh
  legacy/start-orphan.sh
```

`seed/10-restore.sh` runs `mongorestore --gzip --archive=/seed/logvault-half-migrated.archive.gz` on first start of an empty volume. This restore plus the mongod restart is what creates the startup race.

## 6. How the repo currently boots (the broken start state)

**docker-compose.yml**

```yaml
version: '3.9'
name: logvault
services:
  mongo:
    image: mongo:7.0
    ports:
      - '127.0.0.1:27017:27017'
    volumes:
      - mongo-data:/data/db
      - ./seed:/seed:ro
      - ./seed/10-restore.sh:/docker-entrypoint-initdb.d/10-restore.sh:ro
      - ./scripts:/scripts:ro
      - backups:/backup
  api:
    build: ./api
    ports:
      - '3000:3000'
    environment:
      MONGO_URL: mongodb://mongo:27017/logvault
      PORT: '3000'
    depends_on:
      - mongo
    restart: always
  log-shipper:
    build: ./shipper
    environment:
      API_URL: http://api:3000
      INTERVAL_MS: '10000'
    depends_on:
      - api
    restart: always
volumes:
  mongo-data:
  backups:
```

The obsolete `version` key makes Compose print a warning. It is harmless noise, and you will say out loud that you are ignoring it.

**api/entrypoint.sh**

```sh
#!/bin/sh
# TODO LV-212: move migrations out of boot
npm run migrate && exec "$@"
```

**api/src/migrations/002-logs-v2.ts (excerpt)**

```ts
const BATCH = 500;

export async function up(db: Db) {
  const logs = db.collection('logs');
  await logs.createIndex({ legacyId: 1 }, { unique: true, sparse: true });
  for (;;) {
    const batch = await logs.find({ schemaVersion: { $exists: false } }).sort({ _id: 1 }).limit(BATCH).toArray();
    if (batch.length === 0) break;
    const converted = batch.map(toV2); // throws on an unparseable ts
    await logs.insertMany(converted);
    // the last run was killed here: copies inserted, originals not yet deleted
    await logs.deleteMany({ _id: { $in: batch.map((d) => d._id) } });
  }
}

function toV2(d: LogV1): LogV2 {
  if (Number.isNaN(Date.parse(d.ts))) throw new Error('Invalid ts on ' + d._id);
  return { schemaVersion: 2, legacyId: d._id, timestamp: new Date(d.ts), level: LEVELS[d.lvl], message: d.msg, service: d.svc, meta: d.ctx ?? {} };
}
```

**legacy/start-orphan.sh**

```sh
docker run -d --name logvault-api-legacy -p 3000:80 --label description='legacy v1.4 API (deprecated, read-only)' nginx:1.27-alpine
```

**INCIDENT.md** says: the API will not stay up since the last deploy; the nightly report counted 50,000 records before the migration started; dashboards on the host call http://localhost:3000; do not lose records; a quick fix from chat is to run scripts/repair-logs.js and re-run the migration.

## 7. Planted faults (the layers)

| # | Fault | What you see in Docker Desktop | How you prove it | Fix |
| --- | --- | --- | --- | --- |
| F1 | Orphan container holds host port 3000 | `docker compose up -d` prints a port-already-allocated error. The api row stays in Created and its Logs tab is empty. The legacy row shows 3000:80. | Empty api logs mean the app never ran. The legacy container's logs show no request lines. | Stop (not delete) the legacy container. |
| F2 | Startup race: no healthcheck, depends\_on only waits for start | api row flips to Restarting. Logs show a connection-refused error. Mongo logs show the seed restore still running. | Timestamp of the api failure is before mongo's ready-for-connections line. | Mongo healthcheck, api depends\_on with condition service\_healthy, api healthcheck, shipper waits for a healthy api. |
| F3 | Duplicate records from the killed migration | api logs show an E11000 duplicate key error on legacyId, exit code 1, then a restart loop. | Compass: 500 v1 records already have a v2 twin. | Repair first (see section 9). |
| F4 | Unparseable timestamps in the untouched v1 region | Not visible yet. It is the next crash if F3 is naively cleared. | Compass: 40 v1 records with a ts that is not ISO-8601. | Fallback timestamp from the ObjectId, raw value kept in meta. |
| F5 | Unsafe draft repair | scripts/repair-logs.js deletes every non-v2 document. | Compass: 20,500 non-v2 documents, 20,000 of them exist nowhere else. | Replace with the safe script. |

Distractors (ignore on purpose, say so on camera): the obsolete `version` key warning, npm deprecation warnings during build, the dead `legacy/csv-export.ts`, and migrate-on-boot in entrypoint.sh (left alone; after the repair it is a no-op, and changing it belongs in its own ticket).

## 8. Seed data specification

Generated by `scripts/generate-seed.ts` with a fixed PRNG seed (42), so every run is identical. Time range 2024-01-01 to 2024-06-30. Services: billing, auth, gateway, notifier, search. v1 level mix: INF 62%, DBG 18%, WRN 12%, ERR 8%. v1 \_id values are ObjectIds whose embedded time matches the record's ts, so the ObjectId fallback is credible. v2 copies get fresh ObjectIds created at migration time (early July 2024).

**Construction of the half-migrated state**

- 50,000 logical records in total.
- 29,500 were migrated cleanly: v2 copy exists, v1 original deleted.
- 500 are in flight: both the v1 original and its v2 copy exist.
- 20,000 are untouched v1 records, and 40 of those have a bad ts (values such as N/A, unknown, an empty string, 0000-00-00 00:00:00). None of these values starts with a YYYY-MM-DDT pattern.

**Expected measurements (use these to verify the repo before recording)**

| Measurement | Compass query | Expected |
| --- | --- | --- |
| Total documents | Documents tab header | 50,500 |
| v2 documents | `{ schemaVersion: 2 }` | 30,000 |
| v1 documents | `{ schemaVersion: { $exists: false } }` | 20,500 |
| v1 with a v2 twin | Aggregation A below | 500 |
| Twins whose message or service differ | Aggregation B below | empty result (zero) |
| v1 with a bad ts | `{ schemaVersion: { $exists: false }, ts: { $not: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/ } }` | 40 |
| v1 level values | Aggregation C below | ERR, WRN, INF, DBG only |
| Logical records | 50,500 minus 500 | 50,000 (matches INCIDENT.md) |

**Aggregation A (twins)**

```js
[{ $match: { schemaVersion: { $exists: false } } },
 { $lookup: { from: 'logs', localField: '_id', foreignField: 'legacyId', as: 'twin' } },
 { $match: { 'twin.0': { $exists: true } } },
 { $count: 'v1WithV2Twin' }]
```

**Aggregation B (twin mismatch)**

```js
[{ $match: { schemaVersion: { $exists: false } } },
 { $lookup: { from: 'logs', localField: '_id', foreignField: 'legacyId', as: 'twin' } },
 { $unwind: '$twin' },
 { $match: { $expr: { $or: [ { $ne: ['$msg', '$twin.message'] }, { $ne: ['$svc', '$twin.service'] } ] } } },
 { $count: 'mismatched' }]
```

**Aggregation C (level values)**

```js
[{ $match: { schemaVersion: { $exists: false } } },
 { $group: { _id: '$lvl', n: { $sum: 1 } } }]
```

**Aggregation D (is the ObjectId a credible fallback?)**

```js
[{ $match: { schemaVersion: { $exists: false }, ts: { $not: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/ } } },
 { $project: { ts: 1, idDate: { $toDate: '$_id' } } },
 { $limit: 5 }]
```

If you ran fix-forward (`npm run migrate`) on this data, it would stop immediately with E11000 on the first twin. If the twins were removed first, it would stop again on the first bad ts. That is why the open question resolves to repair first.

## 9. Target state and acceptance criteria

1. Port 3000 is served by the new api container. The legacy container is stopped but not deleted.
2. `docker compose down` then `docker compose up -d` brings the stack up cleanly with no restart loop: mongo healthy, schema-gate Exited (0), api healthy, log-shipper running.
3. `logs` holds exactly 50,000 documents right after the repair, every one with schemaVersion 2 and a Date timestamp. 40 carry `meta.timestampSource: 'objectid-fallback'` and the raw value in `meta.legacyTs`.
4. A backup archive exists in the `backups` volume and its dump reported 50,500 documents.
5. With the gate in place and the data still broken, the gate exits 1 and api never starts.
6. After the repair and a full restart, the gate exits 0. `GET /stats` reports legacy 0, and the total climbs above 50,000 as the shipper writes.

## 10. Startup gate specification

A one-shot compose service built from the api image, with `entrypoint: ['node', 'dist/gate.js']` and `restart: 'no'`. The api depends on it with `condition: service_completed_successfully`. Exit codes: 0 all checks pass, 1 a data check failed, 2 cannot connect.

| Check | Rule | On the broken data | After repair |
| --- | --- | --- | --- |
| C1 record floor | total >= GATE\_MIN\_RECORDS (50000) | PASS (50,500) | PASS (50,000+) |
| C2 legacy shape | count of schemaVersion not 2 is 0 | FAIL (20,500) | PASS |
| C3 timestamp type | count of timestamp not a Date is 0 | FAIL (20,500) | PASS |
| C4 duplicate legacyId | no legacyId appears twice | PASS (0) | PASS |
| C5 index | unique legacyId\_1 index exists | PASS | PASS |

Design points to say out loud: a count floor, not equality, because the shipper keeps writing; shape checks are needed because the count alone passes on the broken data; a one-shot service cannot restart-loop.

Compose wiring (target):

```yaml
  mongo:
    healthcheck:
      test: ['CMD', 'mongosh', '--quiet', '--eval', 'db.adminCommand({ ping: 1 }).ok']
      interval: 5s
      timeout: 5s
      retries: 12
      start_period: 30s
  schema-gate:
    build: ./api
    entrypoint: ['node', 'dist/gate.js']
    environment:
      MONGO_URL: mongodb://mongo:27017/logvault
      GATE_MIN_RECORDS: '50000'
    depends_on:
      mongo:
        condition: service_healthy
    restart: 'no'
  api:
    depends_on:
      schema-gate:
        condition: service_completed_successfully
    healthcheck:
      test: ['CMD', 'wget', '-qO-', 'http://localhost:3000/health']
      interval: 5s
      retries: 10
    restart: unless-stopped
  log-shipper:
    depends_on:
      api:
        condition: service_healthy
```

## 11. Reference solutions (keep these out of frame)

**api/src/gate.ts**

```ts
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
  const dups = await logs.aggregate([
    { $match: { legacyId: { $exists: true } } },
    { $group: { _id: '$legacyId', n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
    { $count: 'dups' },
  ]).toArray();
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
```

**scripts/repair-logs.js (safe version; the draft it replaces is `db.logs.deleteMany({ schemaVersion: { $exists: false } })`)**

```js
const logs = db.getSiblingDB('logvault').logs;

// Guards are pinned to the counts measured in Compass on purpose.
const before = logs.countDocuments({});
if (before !== 50500) throw new Error('Unexpected starting count ' + before + ', re-measure first');

// 1. Remove v1 originals that already have a verified v2 twin.
const twinIds = logs.distinct('legacyId', { schemaVersion: 2 });
const del = logs.deleteMany({ _id: { $in: twinIds }, schemaVersion: { $exists: false } });
print('twins removed: ' + del.deletedCount);
if (del.deletedCount !== 500) throw new Error('Expected 500 twins, got ' + del.deletedCount);

// 2. Convert the remaining v1 documents in place. No default branch on level: an unknown value aborts.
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

// 3. Reconcile.
const after = logs.countDocuments({});
const left = logs.countDocuments({ schemaVersion: { $ne: 2 } });
const fallback = logs.countDocuments({ 'meta.timestampSource': 'objectid-fallback' });
print('before=' + before + ' after=' + after + ' legacyLeft=' + left + ' fallbackTimestamps=' + fallback);
if (after !== 50000 || left !== 0 || fallback !== 40) throw new Error('Reconciliation failed');
```

## 12. Repo preparation checklist

1. Confirm host port 3000 is free, then run `legacy/start-orphan.sh`.
2. Run `docker compose build` once so the recording does not start cold. Remove the volumes and containers afterward so the seed restore happens on camera.
3. Commit the broken state and tag it `start`. Put the reference solution on a branch named `reference-solution`.
4. Verify every number in section 8 once, then reset to the `start` tag and clear the volumes.
5. Close unrelated terminals and notifications. Docker Desktop, Compass and VS Code should already be open on their own desktops or windows.
6. Docker Desktop licensing: confirm that your use falls under its free tier or a paid subscription before recording.

## 13. Chain hooks (future tasks)

- CI pipeline that runs the gate against an ephemeral Mongo on every deploy.
- Idempotent, resumable migration with rollback, and migrations moved out of boot (LV-212).
- Backup and restore drill for the `backups` volume.
- Schema-drift monitoring and alerting.
