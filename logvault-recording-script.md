# LogVault re-record — narration + changes

This is one document instead of `README.md` + `changes.txt`. It is the story, the
on-screen cues, and the code you type. It lives outside the repo on purpose: the
recording starts from the broken repo with no prepared change file in the project.

## How to use this

- Read the **Say** lines aloud. They are written the way you talk, not the way a
  ticket is written.
- **Type** the code blocks. Do not paste them. The comments are part of the code:
  type them too, and say why each block exists while you type it.
- **What / Where / Why** are orientation cues for you. Do not read the labels.
  Use them to find the window and the reason, then say it in your own words.
- Times are targets, not lines. If a command takes longer, let it. Dead air is
  better than a rushed explanation.
- If you lose your place, the one-line summary at the top of each phase tells you
  what the phase has to prove.

Target: about 25–26 minutes. If the task limit is 19–20 minutes, cut the twin-
mismatch aggregation (Phase 3, step 3.3), the optional restore drill (Phase 6,
step 6.4), and the gate-log read (step 6.3), then tighten the closing. Do not cut
the gate failing on broken data or the repair guard.

## What this service is (background, use only what you need)

LogVault is an internal log-ingestion API. Application teams `POST` records;
dashboards query them by service, level, and time range. The repo is
TypeScript/Node 20 with MongoDB 7 and Compose. The current data shape is v2:

```js
{ schemaVersion: 2, legacyId: ObjectId, timestamp: Date, level: 'error',
  message: '...', service: 'billing', meta: { req: 'a91f' } }
```

The old v1 shape is:

```js
{ _id: ObjectId, ts: '2024-03-11T09:14:22.481Z', lvl: 'ERR',
  msg: '...', svc: 'billing', ctx: { req: 'a91f' } }
```

`POST /logs` inserts v2. `GET /logs` queries v2. `/health` is liveness; `/ready`
pings Mongo; `/stats` returns total, schemaV2, legacy, and the latest timestamp.
The last deploy ran migration `002-logs-v2` and was killed halfway through.

## Pre-flight (not recorded)

Do this before you press record.

1. **Repo is at the broken start commit.**

   ```sh
   cd ~/Desktop/error-api
   git status --short          # expect no output
   git log --oneline -2        # expect 02250a7 on top of 9b1b37f
   ls README.md changes.txt    # expect "No such file"
   ```

2. **Docker is at a true first boot.** The legacy container is running on 3000;
   the logvault stack is gone; the mongo and backups volumes are empty.

   ```sh
   docker compose down --remove-orphans
   docker rm -f logvault-api-legacy
   docker volume rm logvault_mongo-data logvault_backups
   sh legacy/start-orphan.sh
   ```

3. **Warm the images so the first build does not eat the recording.** This does
   not start a container and does not create the volumes.

   ```sh
   docker compose build
   ```

4. **Open the apps.** Docker Desktop on Containers. VS Code at the repo root
   with `docker-compose.yml`, `scripts/repair-logs.js`, and `api/src` visible.
   MongoDB Compass connected to `mongodb://localhost:27017`.

5. **Hide the answer key.** `reference-solution/` is still in the repo but is
   hidden by `.vscode/settings.json`. Do not open it, and do not mention it.

6. **The old docs are safe.** `README.md` and `changes.txt` are on the pushed
   branch `origin/docs-preserved`. You can pull them later:

   ```sh
   git fetch origin docs-preserved
   git show origin/docs-preserved:README.md
   git show origin/docs-preserved:changes.txt
   ```

7. **Close everything else.** Notifications off, unrelated terminals closed,
   browser tabs down to Docker docs if you need them. The screen should show
   only Docker Desktop, VS Code, Compass, and the terminal.

---

## Opening — 0:00 to 1:30

**Where:** Docker Desktop → Containers. `logvault-api-legacy` is running.
Nothing else from the stack is up.

**Say:**

> I'm starting in Docker Desktop, on the Containers view. The only thing running
> is `logvault-api-legacy` — the old v1.4 deployment. My own stack isn't up yet.
>
> LogVault is an internal log-ingestion API. Application teams ship records to
> it, and dashboards query those records by service, level, and time range. The
> history is the product. If I lose a record while fixing this, I haven't fixed
> anything.
>
> Three constraints shape every decision. Port 3000 has to keep serving the
> dashboards, because that's the contract they already use. The API cannot
> restart-loop. And whatever I change has to be reversible.
>
> The finish line is a clean full restart: Mongo healthy, the startup gate exits
> zero, the API is healthy, and `/stats` says zero legacy documents. I also want
> the gate to fail on the broken data first, so I know it can actually catch the
> problem.
>
> I'm going to work in this order: reproduce the failures, fix the startup
> ordering, measure the data in Compass, write the gate and the repair from those
> measurements, then prove it with a full restart. I'm not going to paste a fix.
> I'm going to write each change after I see the evidence for it.

**Say this once, when the Compose warning appears:**

> Compose is warning that the `version` key is obsolete. That's harmless noise.
> I'm leaving it alone; it isn't part of the failure.

---

## Phase 1 — Reproduce the failures — 1:30 to 6:00

**What this phase proves:** there is more than one fault, and the first one hides
the second. I fix them in the order the system exposes them.

### Step 1.1 — Reproduce the port conflict

**What:** Start only the API container, with no dependencies, so Mongo does not
initialize yet.
**Where:** Docker Desktop → Terminal. If it opens in your home directory, run
`cd ~/Desktop/error-api` first so every later command is in the repo root.
**Why:** If I start the whole stack, Mongo begins restoring the seed while I'm
reading the error. I want the next boot to be a true first boot, so the ordering
race I see later is real, not staged.

**Type:**

```sh
# Reproduce the port conflict without letting Mongo initialize.
# --no-deps isolates the API so the next boot is still a true first boot.
docker compose up -d --no-deps api
```

**Say:**

> The terminal says port 3000 is already allocated. That's the first fact.
>
> The `api` container exists — Compose created it — but it never started. I'm
> opening its Logs tab, and it's empty. That empty log matters: if my TypeScript
> had started and crashed, there would be a stack trace. There isn't. So this
> isn't an API bug yet. Something else owns the port.

### Step 1.2 — Identify who owns 3000

**What:** Confirm which container owns port 3000 and whether it is serving
traffic.
**Where:** Docker Desktop → Containers → `logvault-api-legacy` → Ports column,
then Logs, then Inspect.
**Why:** Before I stop anything, I want to know it's the squatter and that
stopping it won't break a live consumer.

**Say:**

> Back in the container list, the Ports column tells me the truth. The legacy row
> shows `3000` mapped to `80`. That's the squatter.
>
> I'm opening its Logs tab. It has the nginx startup lines and no request lines.
> Nothing is reading it. In the Inspect tab, the label says `legacy v1.4 API
> (deprecated, read-only)`. That tells me it's safe to stop, and worth keeping.

### Step 1.3 — Decide: stop, remap, or delete

**What:** Choose how to free port 3000 without breaking the dashboards.
**Where:** Docker Desktop → `logvault-api-legacy` → Actions → Stop.
**Why:** The dashboards already call 3000, deleting loses a comparison target,
and stopping is the only reversible option.

**Say:**

> I have three options. I can remap my API to another port, but the dashboards
> call `http://localhost:3000`; I'd be fixing my stack by breaking theirs. I can
> delete the legacy container, but that's a one-way door, and I might need to
> compare old and new behavior. Or I can stop it and keep it.
>
> I'm stopping it. It's one button to bring back if I'm wrong. I'm not deleting
> evidence I might need.

**Do:** Press the square Stop icon on the legacy row. Confirm it says Exited.

### Step 1.4 — Start the stack and read the next failure

**What:** Bring up the full stack and let the first real boot happen.
**Where:** Docker Desktop → Terminal.
**Why:** Now that 3000 is free, the next failure is the one the port conflict was
hiding.

**Type:**

```sh
# With 3000 free, let the full stack boot and expose the next layer.
docker compose up -d
```

**Say:**

> Mongo starts, the API starts, and the API immediately begins its migrate step.
> The `api` row flips to Restarting. I'm opening its Logs tab and turning on
> timestamps.
>
> The first migrate line is the API trying to work. Mongo's log tells the real
> story: it opens a first "Waiting for connections" from the temporary server the
> entrypoint uses for the seed, restores 50,500 documents, then opens a second
> "Waiting for connections" when the real server comes up. The API's first
> attempt is stamped before that second line. That's the race: the API starts
> before the database is ready.
>
> On this run, the client's five-second retry happens to cover the restore, so
> the API gets in. That's luck, not ordering. If this run shows a
> connection-refused error instead, that's the same race showing its teeth; the
> fix is identical. And it still restarts. The next line in the API log is the
> real data failure: `E11000 duplicate key` on `legacyId_1`.
>
> So I have two faults stacked. I'm fixing the ordering first. If I fix the data
> while the database is still racing, I won't know which failure I'm looking at.

### Step 1.5 — Decide: no sleep, no restart delay

**What:** Rule out the shortcuts for the startup race before touching the file.
**Where:** The `api` service in `docker-compose.yml` and its restart policy — no
edit yet, this is the decision that shapes the edit.
**Why:** A sleep or a longer restart delay hides the race instead of ordering it,
and both fail on a slower disk or a bigger restore.

**Say:**

> The tempting fix is a `sleep 30` before migrate, or a longer restart delay.
> I'm not doing either. A sleep is a guess about how long the restore takes, and
> it will be wrong on a bigger dataset or a slower disk. A restart delay just
> makes the loop slower. The real fix is for Mongo to announce it's ready and for
> the API to wait for that signal.

---

## Phase 2 — Make startup deterministic — 6:00 to 9:30

**What this phase proves:** the API starts only after Mongo is healthy, the API
has a real health signal, and the shipper waits for it. The data failure will
still be there, and now it will be unambiguous.

### Step 2.1 — Open the compose file

**What:** Read the current startup graph before changing it.
**Where:** VS Code → Explorer → `docker-compose.yml`.
**Why:** The order is controlled here, not in the app; I need to see exactly what
`depends_on` waits for today.

**Say:**

> This is the file that controls the order. Right now `depends_on` only waits for
> the container to start, not for Mongo to be ready. That's the gap.

### Step 2.2 — Give Mongo a real healthcheck

**What:** Add a `healthcheck` to the `mongo` service that asserts the data floor.
**Where:** `docker-compose.yml`, under `mongo`, after the `backups:/backup` volume.
**Why:** The Mongo entrypoint starts a temporary `mongod` to run the seed restore.
A TCP check, and even a ping, can go green against that temporary server before
the restore is finished. This API needs the data, so "healthy" should mean the
data is there.

**Type:**

```yaml
    # A ping only proves mongod is up; it can pass against the temporary server
    # the entrypoint uses while the seed restore runs. This service needs the
    # data, so the healthcheck asserts the record floor before it goes green.
    healthcheck:
      test: ['CMD', 'mongosh', '--quiet', '--eval', 'if (db.getSiblingDB("logvault").logs.countDocuments({}) < 50000) { quit(1) }']
      interval: 5s
      timeout: 5s
      retries: 12
      start_period: 30s
```

**Say while typing:**

> I'm not using `nc` on 27017, and I'm not using a bare ping. The Mongo entrypoint
> runs a temporary server while it restores the seed; a ping can pass against that
> temporary server. So I'm checking the record floor instead: if `logvault` has
> fewer than 50,000 documents, Mongo is not healthy for this API. That's the same
> floor the gate uses. The `start_period` gives the first restore room without
> counting failures.

### Step 2.3 — Make the API wait for healthy Mongo

**What:** Replace the plain `depends_on` list on `api` with a condition.
**Where:** `docker-compose.yml`, `api.depends_on`.
**Why:** `condition: service_healthy` is the difference between "the container
exists" and "the database has the data this API needs."

**Type:**

```yaml
    # Do not start the API until Mongo's healthcheck passes.
    depends_on:
      mongo:
        condition: service_healthy
```

**Say:**

> This is the actual ordering fix. Compose will not start the API until Mongo's
> healthcheck passes. No sleep, no guessing.

### Step 2.4 — Give the API a real health signal

**What:** Add an API healthcheck and change the restart policy.
**Where:** `docker-compose.yml`, `api`, after `depends_on`; replace
`restart: always`.
**Why:** The API only calls `app.listen()` after `connect()` succeeds, so
`/health` is not just "the process is up" — it's "the process can serve." The
shipper can wait on that. `unless-stopped` keeps a manual stop stopped, while
still restarting a crash.

**Type:**

```yaml
    # The API only listens after connect() succeeds, so /health is a real readiness signal.
    healthcheck:
      test: ['CMD', 'wget', '-qO-', 'http://localhost:3000/health']
      interval: 5s
      retries: 10
      start_period: 15s
    # unless-stopped keeps a manual stop stopped, while still restarting a crash.
    restart: unless-stopped
```

**Say:**

> `wget` is in the Node Alpine image, so I don't need to add a package. And
> `unless-stopped` is deliberate: if I stop the API by hand during maintenance, I
> don't want it to come back on its own. A crash still restarts.

### Step 2.5 — Make the shipper wait for a healthy API

**What:** Replace the shipper's plain `depends_on` with a condition.
**Where:** `docker-compose.yml`, `log-shipper.depends_on`.
**Why:** Otherwise the shipper spins on connection errors while the API is still
starting, and its log becomes noise.

**Type:**

```yaml
    # Wait for a healthy API instead of spinning on connection errors.
    depends_on:
      api:
        condition: service_healthy
```

### Step 2.6 — Re-run and confirm the next failure is data

**What:** Apply the new startup graph and let the stack boot again.
**Where:** Docker Desktop → Terminal.
**Why:** The ordering fix has to be proven separately from the data fix; if the
API still fails, it must be for the data reason and nothing else.

**Type:**

```sh
# Apply the ordering fix. Mongo should now be healthy before the API starts.
docker compose up -d
```

**Say:**

> Compose recreates Mongo and the API. Mongo goes healthy once the record floor is
> there. Only then does the API start. And it still dies — but now the log is
> clean: it connects, it runs the migration, and it hits the same `E11000`
> duplicate key. That's exactly what I wanted. The ordering is fixed. The next
> failure is unambiguously the data.
>
> Compose may also print that the shipper didn't start because the API didn't
> become healthy. That's the shipper doing the right thing: it's waiting, not
> spinning.

---

## Phase 3 — Measure before touching data — 9:30 to 12:30

**What this phase proves:** the repair is driven by counts, not by a hunch. The
numbers decide what is safe to delete, what to convert, and what to preserve.

**Where:** MongoDB Compass → connect to `mongodb://localhost:27017` → `logvault`
→ `logs`.

**Say:**

> I'm switching to Compass because the repair decisions depend on counts. I'm not
> going to run a delete based on a guess.

### Step 3.1 — Total, v2, and v1 counts

**What:** Establish the real size and shape of the collection.
**Where:** Compass → `logvault` → `logs` → Documents tab, then the filter bar.
**Why:** Every later decision — what to delete, what to convert — depends on these
three numbers; without them the repair is a guess.

**Type / run these filters one at a time:**

```js
{}
```

```js
{ schemaVersion: 2 }
```

```js
{ schemaVersion: { $exists: false } }
```

**Say:**

> The total is 50,500. Thirty thousand are v2. Twenty thousand five hundred are
> still v1. The incident note says the nightly report counted 50,000 logical
> records before the migration. 50,500 documents for 50,000 logical records means
> 500 of them are duplicates — a v1 original and a v2 copy of the same record.

### Step 3.2 — Prove the twins

**What:** Count v1 rows that a v2 row already points at.
**Where:** Compass → `logs` → Aggregations tab. Type this pipeline, then Run.
**Why:** The 500-document arithmetic predicts twins, but prediction is not proof;
this counts them directly before I consider deleting anything.

```js
[
  { $match: { schemaVersion: { $exists: false } } },
  { $lookup: { from: 'logs', localField: '_id', foreignField: 'legacyId', as: 'twin' } },
  { $match: { 'twin.0': { $exists: true } } },
  { $count: 'v1WithV2Twin' }
]
```

**Say:**

> Five hundred. That matches the arithmetic. Each of those v1 rows already has a
> v2 row pointing at it through `legacyId`.

### Step 3.3 — Check the twins agree before deleting anything

**What:** Compare each v1 original with its v2 twin.
**Where:** Same Aggregations tab, replace the pipeline.
**Why:** A twin with different content is not a duplicate; deleting it would lose
data, so the delete is only safe if this returns zero.

```js
[
  { $match: { schemaVersion: { $exists: false } } },
  { $lookup: { from: 'logs', localField: '_id', foreignField: 'legacyId', as: 'twin' } },
  { $unwind: '$twin' },
  { $match: { $expr: { $or: [
    { $ne: ['$msg', '$twin.message'] },
    { $ne: ['$svc', '$twin.service'] }
  ] } } },
  { $count: 'mismatched' }
]
```

**Say:**

> Empty result. Zero mismatches. That's the check that makes the delete safe: the
> v2 copy has the same message and service as the v1 original. If this returned
> rows, I would not delete the originals; I'd have to reconcile them first.

### Step 3.4 — Count the bad timestamps

**What:** Count v1 rows whose `ts` is not an ISO date string.
**Where:** Compass → filter bar.
**Why:** These are the rows that will make the migration throw after the twins
are cleared; the repair needs a strategy for exactly this set.

```js
{ schemaVersion: { $exists: false }, ts: { $not: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/ } }
```

**Say:**

> Forty. These are the ones that would crash the migration after I cleared the
> twins. The v1 `ts` is a string, and some of them aren't dates at all: `N/A`,
> `unknown`, an empty string. The migration does `Date.parse` and throws.

### Step 3.5 — Check the level vocabulary

**What:** List every distinct v1 `lvl` value and its count.
**Where:** Compass → Aggregations tab.
**Why:** The v1-to-v2 mapping must be total; an unmeasured level would abort the
repair halfway through the collection.

```js
[
  { $match: { schemaVersion: { $exists: false } } },
  { $group: { _id: '$lvl', n: { $sum: 1 } } },
  { $sort: { _id: 1 } }
]
```

**Say:**

> Only `ERR`, `WRN`, `INF`, `DBG`. That means the v1-to-v2 level mapping is total
> for this dataset. I'll still write the mapping with no default, so an unknown
> level aborts the repair instead of silently becoming `info`.

### Step 3.6 — Check whether the ObjectId is a credible fallback

**What:** Compare the bad `ts` values with the timestamps embedded in `_id`.
**Where:** Compass → Aggregations tab.
**Why:** If the ObjectId dates are nonsense, there is no honest fallback and those
rows need a different decision; I check before I rely on it.

```js
[
  { $match: { schemaVersion: { $exists: false },
              ts: { $not: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/ } } },
  { $project: { ts: 1, idDate: { $toDate: '$_id' } } },
  { $limit: 5 }
]
```

**Say:**

> The `ts` values are junk, but the `idDate` values are real 2024 dates, and
> they're close to where those records sit in the timeline. MongoDB ObjectIds
> embed a timestamp. So the ObjectId is a credible fallback — but it's still a
> fallback. I'm going to mark those 40 records and keep the raw bad value in
> `meta.legacyTs`. I'm not going to pretend the original timestamp was valid.

### Step 3.7 — Decide: repair first, and back up first

**What:** Choose the order of the fix and the rollback plan.
**Where:** `scripts/repair-logs.js` and the `backups` volume — no write yet.
**Why:** Fix-forward collides with the twins and the bad timestamps; repairing
into a known dataset with a backup is the only order that is both safe and
diagnosable.

**Say:**

> Now the judgment call. I can fix forward by re-running the migration, or repair
> the data first. Fix-forward stops immediately on the first twin: the migration
> inserts a v2 copy and the unique index rejects it. If I removed the twins
> first, it would stop again on the first bad timestamp. So repair first.
>
> The chat draft in `scripts/repair-logs.js` deletes every non-v2 document. That
> would delete 20,500 rows, and 20,000 of them exist nowhere else. I'm not
> running it. I'm replacing it.
>
> And before I change a single document, I'm taking a backup. No backup, no
> repair.

---

## Phase 4 — Write the gate from the finish line — 12:30 to 17:00

**What this phase proves:** the gate encodes the acceptance criteria, it fails on
the broken data, and it stops the API from starting on a bad deploy. I write it
before the repair so I can see it fail.

### Step 4.1 — Create the gate

**What:** A read-only startup check with five checks and three exit codes.
**Where:** VS Code → Explorer → `api/src` → New File → `gate.ts`.
**Why:** The API should not be allowed to serve a database that is half-migrated.
The gate is the definition of "safe to start," and it runs before the API.

**Type the whole file, comments included:**

```ts
import { MongoClient } from 'mongodb';

// The gate is read-only on purpose. It answers one question before the API is
// allowed to serve: is this database in the shape the v2 code expects?
const MONGO_URL = process.env.MONGO_URL ?? 'mongodb://mongo:27017/logvault';
const MIN_RECORDS = Number(process.env.GATE_MIN_RECORDS ?? '0');

type CheckResult = { id: string; label: string; ok: boolean };

async function main(): Promise<number> {
  const client = new MongoClient(MONGO_URL, { serverSelectionTimeoutMS: 5000 });

  // Exit 2 is reserved for "cannot connect", so a failed deploy can tell an
  // infrastructure problem apart from a data problem.
  try {
    await client.connect();
  } catch (err) {
    console.error('GATE ERROR cannot connect: ' + (err as Error).message);
    return 2;
  }

  const logs = client.db().collection('logs');
  const results: CheckResult[] = [];

  const record = (id: string, label: string, ok: boolean, detail: string): void => {
    results.push({ id, label, ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + id + ' ' + label + ': ' + detail);
  };

  // C1 is a floor, not equality: the log-shipper keeps writing after the repair,
  // so an exact total would turn a healthy system into a failed gate.
  const total = await logs.countDocuments({});
  record('C1', 'record floor', total >= MIN_RECORDS, total + ' >= ' + MIN_RECORDS);

  // C2 is the check the count alone cannot make. A half-migrated collection can
  // have 50,500 documents and still be unusable by the v2 API.
  const legacy = await logs.countDocuments({ schemaVersion: { $ne: 2 } });
  record('C2', 'documents not schemaVersion 2', legacy === 0, legacy + ' (expected 0)');

  // C3 protects sorting and date-range queries. A missing or string timestamp
  // passes a naive document count but breaks every dashboard query.
  const badTs = await logs.countDocuments({ timestamp: { $not: { $type: 'date' } } });
  record('C3', 'timestamp not a Date', badTs === 0, badTs + ' (expected 0)');

  // C4 checks the uniqueness invariant the migration depends on, without
  // trusting the index alone. Two v2 rows for one legacy row is data corruption.
  const dup = await logs
    .aggregate([
      { $match: { legacyId: { $exists: true } } },
      { $group: { _id: '$legacyId', n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
      { $count: 'groups' },
    ])
    .toArray();
  const dupGroups = dup[0]?.groups ?? 0;
  record('C4', 'duplicate legacyId groups', dupGroups === 0, dupGroups + ' (expected 0)');

  // C5 verifies the index itself. The migration creates it once; a restored
  // database can have the right documents and still be missing the constraint.
  const indexes = await logs.listIndexes().toArray();
  const hasUnique = indexes.some((i) => i.name === 'legacyId_1' && i.unique === true);
  record('C5', 'unique legacyId index', hasUnique, hasUnique ? 'present' : 'missing');

  // One machine-readable line at the end: CI can grep for "failed":0, and the
  // compose log keeps the full human-readable table above it.
  const failed = results.filter((r) => !r.ok).length;
  console.log('GATE_SUMMARY ' + JSON.stringify({ at: new Date().toISOString(), failed, total }));

  await client.close();
  return failed === 0 ? 0 : 1;
}

main().then((code) => process.exit(code));
```

**Say while typing:**

> C1 is a floor, not equality, because the shipper keeps writing. If I checked
> for exactly 50,000, a healthy system would fail the gate ten seconds later.
>
> C2 and C3 are the shape checks. A count of 50,500 passes even when 20,500 of
> those documents are the wrong shape. That's why a count alone is not a gate.
>
> C4 checks duplicates without trusting the index. C5 checks the index itself.
> Those are different failure modes.
>
> Exit 0 is pass, 1 is a data failure, 2 is cannot connect. The orchestrator can
> tell those apart.

### Step 4.2 — Add the one-shot gate service

**What:** Add a `schema-gate` service that runs the compiled gate once.
**Where:** `docker-compose.yml`, after `mongo`, before `api`.
**Why:** A one-shot service cannot restart-loop. It exits with a verdict, and
Compose can hold the API until that verdict is zero.

**Type:**

```yaml
  schema-gate:
    build: ./api
    entrypoint: ['node', 'dist/gate.js']
    command: []
    environment:
      MONGO_URL: mongodb://mongo:27017/logvault
      GATE_MIN_RECORDS: '50000'
    depends_on:
      mongo:
        condition: service_healthy
    # A one-shot service cannot restart-loop; it exits and leaves its verdict.
    restart: 'no'
```

**Say:**

> `command: []` clears the image's default `node dist/server.js`, so the container
> runs exactly `node dist/gate.js`. Overriding the entrypoint also skips
> `entrypoint.sh`, so the gate does not run the migration it is supposed to check.
> The gate waits for Mongo healthy, then runs once. `restart: 'no'` is the point:
> a failed gate should leave a failed container, not a loop.

### Step 4.3 — Build and run the gate on the broken data

**What:** Compile the gate and run it once against the half-migrated collection.
**Where:** Docker Desktop → Terminal.
**Why:** A gate that has never failed is unproven; I need to see it reject the
data I just measured before I trust it to guard the API.

**Type:**

```sh
# The gate is compiled TypeScript in the API image, so it needs a build.
docker compose build api schema-gate
```

```sh
# Run the gate once against the half-migrated database.
docker compose run --rm schema-gate
```

**Say:**

> I'm building both images because the gate service uses the same `./api` build
> context. Then I run it as a one-off. It should fail — and it does. C1 passes:
> 50,500 is above the floor. C2 and C3 fail: 20,500 documents are not v2, and
> 20,500 don't have a Date timestamp. C4 and C5 pass. Exit code 1.
>
> That's the gate doing its job. If it passed here, it would be useless.

### Step 4.4 — Wire the API to the gate and prove fail-closed

**What:** Make the API depend on the gate completing successfully.
**Where:** `docker-compose.yml`, `api.depends_on`, next to the Mongo condition.
**Why:** This is what turns the gate from a report into a control. A bad deploy
should stop before the API starts, not crash-loop after it starts.

**Type:**

```yaml
    depends_on:
      mongo:
        condition: service_healthy
      # Fail closed: a failed gate must block the API.
      schema-gate:
        condition: service_completed_successfully
```

**Say:**

> Now the API has two conditions: Mongo healthy, and the gate completed
> successfully. If the gate exits 1, the API never starts. That's fail-closed.

**Type:**

```sh
# The old api/shipper containers were created before the gate dependency
# existed. Remove just those two so the next up evaluates the new graph.
docker compose rm -sf api log-shipper

docker compose up -d
```

**Say:**

> I'm removing the old API and shipper containers first. Compose is holding the
> pre-gate API container, and I don't want it to keep restarting in the
> background while I claim the gate blocked it. Removing them is safe; the data
> is in Mongo, not in those containers.
>
> Now `up` runs Mongo, then the gate, and stops. The command exits with an error;
> that's the gate's verdict, not a Compose bug. The gate exits 1. The API
> container is Created, not Restarting. The shipper is Created too. That's
> exactly the behavior I want: a bad deploy leaves a clear failed gate and no
> crash loop.

**Where:** Docker Desktop → Containers, or Terminal.

**Type:**

```sh
docker compose ps -a
```

**Say:**

> You can see it in the list: Mongo healthy, schema-gate Exited with code 1, api
> Created, shipper Created. Nothing is looping.

---

## Phase 5 — Repair the data safely — 17:00 to 22:00

**What this phase proves:** the 20,000 unique v1 records survive, the 500 twins
are removed, the 40 bad timestamps get a marked fallback, and the repair is
reversible.

### Step 5.1 — Back up before writing

**What:** Dump the current 50,500-document database into the `backups` volume.
**Where:** Docker Desktop → Terminal.
**Why:** The repair is a write. If the counts are wrong or the pipeline has a
bug, the backup is the way back.

**Type:**

```sh
# One archive, named with a UTC timestamp, written to the mounted backups volume.
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
docker compose exec -T mongo mongodump \
  --gzip --archive=/backup/pre-repair-$STAMP.archive.gz --db=logvault
```

**Say:**

> The output says 50,500 documents. That's the same number I measured in Compass.
> The archive is in the `backups` volume, not on my laptop, so it survives a
> container restart. I'll prove it restores later.

### Step 5.2 — Replace the unsafe draft

**What:** Replace the chat draft with a guarded, in-place repair.
**Where:** VS Code → `scripts/repair-logs.js`. Select all, delete, type this.
**Why:** The draft deletes every non-v2 document. This version only deletes a v1
row when a verified v2 twin points at it, converts the rest, and refuses to run
on a dataset it wasn't measured against.

**Type the whole file, comments included:**

```js
// Safe replacement for the chat draft that deleted every non-v2 document.
// This version only deletes a v1 original when a v2 twin already points at it,
// then converts the rest in place.
const logs = db.getSiblingDB('logvault').logs;

// These are the counts measured in Compass before the repair. They are pinned
// on purpose: if the dataset is not the one we measured, stop before writing.
const EXPECTED = {
  before: 50500,
  twins: 500,
  converted: 20000,
  after: 50000,
  fallback: 40,
};

const before = logs.countDocuments({});
if (before !== EXPECTED.before) {
  throw new Error('Unexpected starting count ' + before + ', re-measure first');
}

// Only delete v1 rows whose _id is already referenced by a v2 legacyId.
// Compass showed 500 twin pairs and zero message/service mismatches, so the v2
// copy is the better copy and the v1 original is redundant.
const twinIds = logs.distinct('legacyId', { schemaVersion: 2 });
const removed = logs.deleteMany({ _id: { $in: twinIds }, schemaVersion: { $exists: false } });
print('twins removed: ' + removed.deletedCount);
if (removed.deletedCount !== EXPECTED.twins) {
  throw new Error('Expected ' + EXPECTED.twins + ' twins, got ' + removed.deletedCount);
}

// Convert the remaining v1 rows in place. The pipeline runs in four stages:
// 1. map the v1 fields, using $dateFromString with onError:null for bad ts;
// 2. record where the timestamp came from and keep the raw bad value;
// 3. fall back to the ObjectId only when parsing failed;
// 4. remove the v1 fields so every document has one shape.
const converted = logs.updateMany({ schemaVersion: { $exists: false } }, [
  {
    $set: {
      schemaVersion: 2,
      legacyId: '$_id',
      timestamp: { $dateFromString: { dateString: '$ts', onError: null, onNull: null } },
      level: {
        $switch: {
          branches: [
            { case: { $eq: ['$lvl', 'ERR'] }, then: 'error' },
            { case: { $eq: ['$lvl', 'WRN'] }, then: 'warn' },
            { case: { $eq: ['$lvl', 'INF'] }, then: 'info' },
            { case: { $eq: ['$lvl', 'DBG'] }, then: 'debug' },
          ],
          // No default: an unknown level must abort the repair, not become "info".
        },
      },
      message: '$msg',
      service: '$svc',
      meta: { $ifNull: ['$ctx', {}] },
    },
  },
  {
    $set: {
      'meta.timestampSource': {
        $cond: [{ $eq: ['$timestamp', null] }, 'objectid-fallback', 'original'],
      },
      'meta.legacyTs': {
        $cond: [{ $eq: ['$timestamp', null] }, '$ts', '$$REMOVE'],
      },
    },
  },
  {
    $set: {
      timestamp: { $ifNull: ['$timestamp', { $toDate: '$_id' }] },
    },
  },
  { $unset: ['ts', 'lvl', 'msg', 'svc', 'ctx'] },
]);
print('converted: ' + converted.modifiedCount);
if (converted.modifiedCount !== EXPECTED.converted) {
  throw new Error('Expected ' + EXPECTED.converted + ' conversions, got ' + converted.modifiedCount);
}

// Reconcile with the same numbers the gate checks. A failure here is cheaper to
// diagnose than a failed deploy.
const after = logs.countDocuments({});
const legacyLeft = logs.countDocuments({ schemaVersion: { $ne: 2 } });
const fallback = logs.countDocuments({ 'meta.timestampSource': 'objectid-fallback' });
print(
  'before=' + before +
  ' after=' + after +
  ' legacyLeft=' + legacyLeft +
  ' fallbackTimestamps=' + fallback,
);
if (after !== EXPECTED.after || legacyLeft !== 0 || fallback !== EXPECTED.fallback) {
  throw new Error('Reconciliation failed');
}

// The ops report is the permanent record of what the repair did, independent of
// container logs that get rotated away.
db.getSiblingDB('logvault').ops_reports.insertOne({
  kind: 'logs-v2-repair',
  at: new Date(),
  before,
  twinsRemoved: removed.deletedCount,
  converted: converted.modifiedCount,
  fallbackTimestamps: fallback,
  after,
});
print('ops_reports: wrote logs-v2-repair');
```

**Say while typing:**

> The first guard is a safety interlock. If the total isn't 50,500, I'm not on the
> dataset I measured, and I want the script to stop before it writes anything.
>
> The twin delete is the only destructive step. It's scoped to v1 rows whose
> `_id` is already referenced by a v2 `legacyId`. I checked that the twins agree,
> so the v2 copy is the one to keep.
>
> The conversion is an update pipeline. `$dateFromString` turns a valid `ts` into
> a Date. If it can't, `onError: null` gives me null instead of throwing. Then I
> record `timestampSource` and keep the raw value in `meta.legacyTs`. Only after
> that do I fall back to the ObjectId. The order matters: I want the provenance
> recorded before I replace the field.
>
> The `$switch` for levels has no default. If an unknown level shows up, the
> pipeline aborts. That's deliberate: a silent `info` would corrupt the data
> quietly.
>
> At the end I reconcile the same numbers the gate checks, and I write an
> `ops_reports` document. The logs rotate; the ops report stays.

### Step 5.3 — Run the repair

**What:** Execute the guarded repair against the live collection.
**Where:** Docker Desktop → Terminal.
**Why:** The script is mounted into the mongo container, so this runs the exact
file I just typed against the exact data I measured.

**Type:**

```sh
# The mongo container has ./scripts mounted at /scripts, so saving the file is
# enough. No rebuild, no restart.
docker compose exec -T mongo mongosh --quiet /scripts/repair-logs.js
```

**Say:**

> The output is the whole story: 500 twins removed, 20,000 converted, before
> 50,500, after 50,000, legacy left zero, fallback timestamps 40. The ops report
> is written. Exit code zero.
>
> That `50,000` is the right number: 50,500 documents minus 500 duplicates is
> 50,000 logical records, exactly what the incident note says we had before the
> migration.
>
> If I ran it again, the first guard would stop me at 50,000. That's deliberate.
> This is a one-shot repair for a known dataset, not a migration I want to replay
> blindly.

### Step 5.4 — Verify in Compass

**What:** Re-run the measurements and inspect the provenance fields.
**Where:** Compass → `logvault` → `logs` → filter bar, then the `ops_reports`
collection.
**Why:** The script's own print statements could agree with a buggy script; the
independent view is what confirms the data actually changed shape.

```js
{ 'meta.timestampSource': 'objectid-fallback' }
```

**Say:**

> I'm checking the same numbers in Compass, not just trusting the script's own
> print statements. Total 50,000. v2 50,000. Legacy zero. Fallback 40. The ops
> report is in `ops_reports`.
>
> The 40 fallback records still have their original bad value in `meta.legacyTs`.
> Nothing was silently invented.

### Step 5.5 — Let the gate pass and start the API

**What:** Re-evaluate the one-shot gate on repaired data and bring the API up.
**Where:** Docker Desktop → Terminal.
**Why:** The gate must pass through the same path that blocked the API, not a
manual bypass; this proves the control works in both directions.

**Type:**

```sh
# The gate container is one-shot; it stays Exited(1) until it is recreated.
# Remove just that container so up runs a fresh check.
docker compose rm -sf schema-gate

docker compose up -d
```

**Say:**

> The gate already failed once, so its container is still sitting there with exit
> code 1. I remove just that container so `up` runs a fresh check. This is not
> hiding a failure; it's how a one-shot service gets re-evaluated.
>
> Now the gate runs again. It passes all five checks. The API starts, becomes
> healthy, and the shipper starts only after that. No loop.

**Type:**

```sh
# Wait for the API healthcheck to go green, then read the stats endpoint.
until curl -sf http://localhost:3000/health >/dev/null; do sleep 1; done
curl -s http://localhost:3000/stats
```

**Say:**

> Total is 50,000 and climbing, because the shipper is writing again. Legacy is
> zero. That's why the gate uses a floor, not an exact count.

---

## Phase 6 — Prove it survives a restart — 22:00 to 24:30

**What this phase proves:** the fix is in the data and the compose file, not in a
running container. A full stop/start keeps the repair and passes the gate again.

### Step 6.1 — Full restart without deleting volumes

**What:** Stop every container and start the stack again from the same volumes.
**Where:** Docker Desktop → Terminal.
**Why:** The fix has to live in the compose file and the data, not in a container
that happens to still be running.

**Type:**

```sh
# Keep the volumes. -v would delete the repaired data and re-seed the broken
# dataset on the next boot, which is the opposite of the proof.
docker compose down

docker compose up -d
```

**Say:**

> This is the test that matters. `down` removes the containers, not the volumes.
> `up` starts from scratch: Mongo, gate, API, shipper. The seed restore does not
> run again because the volume already has data.
>
> The gate passes again. The API is healthy. The shipper is running. The restart
> count is zero.

### Step 6.2 — Show the status and the stats

**What:** Read the final state from Docker and from the API itself.
**Where:** Docker Desktop → Containers, and Terminal.
**Why:** Two independent surfaces — orchestrator state and application state —
should agree before I call it done.

**Type:**

```sh
# Wait for the API healthcheck to go green before the final read.
until curl -sf http://localhost:3000/health >/dev/null; do sleep 1; done

docker compose ps -a
docker inspect -f 'restarts={{.RestartCount}} status={{.State.Status}}' logvault-api-1
docker ps -a --filter name=logvault-api-legacy --format '{{.Names}}\t{{.Status}}\t{{.Ports}}'
curl -s http://localhost:3000/stats
```

**Say:**

> Mongo is healthy. The gate is Exited with code 0. The API is Up and healthy.
> The shipper is Up. The legacy container is still there, still stopped, not
> deleted, and it has no ports. Port 3000 is served by the new API.
>
> The API's restart count is zero. The stats endpoint says legacy zero. That's
> the finish line.

### Step 6.3 — Read the gate log

**What:** Show the five check lines and the machine-readable summary.
**Where:** Terminal.
**Why:** The exit code is the control, but the log is the human explanation of
what passed and why CI can trust the summary line.

**Type:**

```sh
# Five checks plus the machine-readable summary line.
docker compose logs schema-gate | grep -E 'PASS|FAIL|GATE_SUMMARY'
```

**Say:**

> Five passes, zero failures. The summary line is machine-readable, so CI can
> grep for `"failed":0` instead of parsing the pretty lines.

### Step 6.4 — Optional: prove the backup restores

**What:** Restore the pre-repair archive into a scratch database, count it, drop
it.
**Where:** Terminal.
**Why:** A backup you haven't restored is a hope, not a rollback plan. Restoring
to a scratch namespace proves the archive without touching the repaired data.

**Type:**

```sh
# Find the archive we wrote before the repair.
ARCHIVE=$(docker compose exec -T mongo sh -c 'ls /backup/pre-repair-*.archive.gz | tail -1' | tr -d '\r')
echo "$ARCHIVE"

# Restore into a scratch database, not over logvault.
docker compose exec -T mongo mongorestore --gzip --archive="$ARCHIVE" \
  --nsFrom='logvault.*' --nsTo='logvault_rollback.*' --drop

# The broken state had 50,500 documents and 20,500 legacy rows.
docker compose exec -T mongo mongosh --quiet --eval '
  print("rollback_total=" + db.getSiblingDB("logvault_rollback").logs.countDocuments({}));
  print("rollback_legacy=" + db.getSiblingDB("logvault_rollback").logs.countDocuments({schemaVersion:{$ne:2}}));
'

# Clean up the scratch database so the proof does not leave state behind.
docker compose exec -T mongo mongosh --quiet --eval '
  db.getSiblingDB("logvault_rollback").dropDatabase();
  print("scratch dropped");
'
```

**Say:**

> The restore reports 50,500 documents, and the scratch count matches. That's the
> pre-repair state, exactly as it was. The production database is untouched. If
> the repair had gone wrong, this is the archive I would restore.

---

## Closing — 24:30 to 26:00

**Where:** Docker Desktop → Containers, with the terminal visible.

**Say:**

> Here's what changed, and why.
>
> The compose file now waits for real health, not just a started container. Mongo
> is healthy only when the record floor is present, so a half-finished seed
> restore cannot turn it green. The API waits for Mongo to be healthy, and it has
> its own healthcheck. The shipper waits for a healthy API. The API's restart
> policy is `unless-stopped`, so a manual stop stays stopped but a crash still
> restarts.
>
> The gate is new. It checks the record floor, the schema shape, the timestamp
> type, duplicate `legacyId` groups, and the unique index. It exits 0, 1, or 2,
> and it runs before the API. On the broken data it failed with two checks and
> blocked the API. On the repaired data it passed.
>
> The repair script is new. The old draft would have deleted 20,500 rows. The new
> one guards on the measured count, removes only the 500 verified twins, converts
> the remaining 20,000 in place, and gives the 40 bad timestamps an ObjectId
> fallback with the raw value preserved in `meta.legacyTs`. It reconciles the
> counts and writes an ops report. And there's a pre-repair backup in the
> `backups` volume; I proved it restores into a scratch database.
>
> I deliberately did not change the entrypoint's migrate-on-boot. After the
> repair it's a no-op, and moving migrations out of boot is a separate ticket.
> I did not touch the dead CSV export. I did not delete the legacy container. I
> did not use `down -v` after the repair, because that would wipe the repaired
> data and re-seed the broken dataset.
>
> The result is a clean full restart: Mongo healthy, gate exit 0, API healthy,
> shipper running, restart count zero, and `/stats` showing zero legacy
> documents. That's the proof.

---

## Appendix A — Change log (what the viewer should see differently)

| File | Change | Why |
| --- | --- | --- |
| `docker-compose.yml` | Mongo `healthcheck` asserts the 50,000-record floor; `start_period: 30s` | A ping can pass against the temporary server the entrypoint uses during the seed restore. The service needs the data, not just a listening port. |
| `docker-compose.yml` | `api.depends_on.mongo.condition: service_healthy` | The API must not start until the restore is done. Replaces the plain list. |
| `docker-compose.yml` | API `healthcheck` on `/health` | The API listens only after `connect()`, so this is a real readiness signal. |
| `docker-compose.yml` | API `restart: unless-stopped` | Manual stops stay stopped; crashes still restart. |
| `docker-compose.yml` | `log-shipper.depends_on.api.condition: service_healthy` | The shipper should wait, not spin on connection errors. |
| `docker-compose.yml` | New `schema-gate` service, `restart: 'no'`, `command: []` | A one-shot, fail-closed data check that cannot restart-loop. |
| `docker-compose.yml` | `api.depends_on.schema-gate.condition: service_completed_successfully` | A failed gate blocks the API instead of letting it crash-loop. |
| `api/src/gate.ts` | New read-only gate: C1 floor, C2 shape, C3 Date, C4 duplicates, C5 index; exit 0/1/2 | Encodes the acceptance criteria and produces a machine-readable summary. |
| `scripts/repair-logs.js` | Replaced the delete-everything draft with a guarded twin-removal and in-place conversion; 40 ObjectId fallbacks; reconciliation; ops report | Preserves 20,000 unique records, handles the 40 bad timestamps, and is reversible. |
| `README.md` | Removed | The stale v1 readme was replaced by this recording script; the old file is on `origin/docs-preserved`. |
| `changes.txt` | Removed | The old cue sheet was merged into this document; the old file is on `origin/docs-preserved`. |

**Deliberately unchanged:**

- `api/entrypoint.sh` still runs `npm run migrate` on boot. After the repair it's
  a no-op. Moving migrations out of boot is a separate ticket (LV-212).
- `api/src/migrations/002-logs-v2.ts` is unchanged. The repair makes it safe to
  re-run; rewriting the migration is a different change.
- `api/src/legacy/csv-export.ts` is dead code. It's a distractor.
- `api/src/routes/*`, `api/src/models/*`, the seed archive, and `INCIDENT.md`
  are unchanged.
- The obsolete `version: '3.9'` key stays. It's a warning, not a fault.

## Appendix B — Numbers to expect

| Measurement | Broken | After repair |
| --- | --- | --- |
| Total documents | 50,500 | 50,000 at repair, then climbs with the shipper |
| `schemaVersion: 2` | 30,000 | 50,000 |
| Legacy (no `schemaVersion`) | 20,500 | 0 |
| v1 rows with a v2 twin | 500 | 0 |
| Twin mismatches | 0 | 0 |
| Bad timestamps | 40 | 0 (40 marked `objectid-fallback`) |
| Gate result | `failed: 2` (C2, C3) | `failed: 0` |
| API state | Restarting, exit 1, E11000 | Up, healthy, restart count 0 |
| Port 3000 | legacy container | new API container |

## Appendix C — If you need to reset and re-record

The broken start state is the commit tagged `start` plus the Docker reset below.

```sh
cd ~/Desktop/error-api
git reset --hard start
git clean -fd -e .vscode
docker compose down --remove-orphans
docker rm -f logvault-api-legacy
docker volume rm logvault_mongo-data logvault_backups
sh legacy/start-orphan.sh
docker compose build
```

Then start the recording at the opening. Do not run `docker compose up` during
the reset; the first `up` on camera should be the `--no-deps api` command.

If you already repaired the data and want to keep the evidence, do not run
`docker volume rm`. Capture the logs first, then reset.

## Appendix D — Things not to do on camera

- Do not paste the gate or the repair from this file. Type them.
- Do not run the chat draft. It deletes 20,000 records that exist nowhere else.
- Do not run `docker compose down -v` after the repair. It deletes the repaired
  volume and the next boot re-seeds the broken data.
- Do not delete the legacy container. Stop it and keep it.
- Do not remap the API away from 3000. The dashboards already use 3000.
- Do not add a sleep or a longer restart delay. Use healthchecks and conditions.
- Do not "fix" the `version` warning, the npm deprecation warnings, or the dead
  CSV export. They are not the failure.
- Do not open `reference-solution/`. It is hidden for a reason.
