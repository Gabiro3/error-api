Recording Script: Stabilize a Crash-Looping Logging Service
Read everything aloud except headings and code blocks. Code blocks are typed or pasted, not read. For every action, say what you are doing, where it is on screen, and why it matters to the final proof. Labels differ slightly between app versions, so say what you actually see. On Windows PowerShell use curl.exe instead of curl.
Target about 19:00 (Intro 2:00, Task 14:00, Epilogue 3:00). If you run long, skip the Bind mounts tab in step 8 and shorten the reflection.

Intro
I'm in Docker Desktop, on the Containers view. Containers is highlighted in the left sidebar, and the list shows one running container, logvault-api-legacy. My own stack isn't running yet. I start here because this view is the ground truth for what is running before I touch anything.
Docker Desktop is my main app: I use it to diagnose the containers, run commands inside them, and prove the final result. MongoDB Compass is where I measure the data, because the repair decisions depend on counts, not guesses. VS Code holds the compose file, the repair script and the gate, because those are the three files I will change.
The plan has five phases, each built on the last: diagnose the containers, re-sequence startup, measure the data, write the repair and the gate from those measurements, and prove it with a full restart. My constraints are: no record can be lost, the dashboards need port 3000, the gate can't cause a restart loop, and the repair must be reversible.
I'm done when, after a full restart, the gate passes and nothing loops; port 3000 is served by the new api; fifty thousand records remain, all in the new schema; and the gate failed on the broken data before it passed on the repaired data.

Task
1. Docker Desktop: diagnose the containers
I switch to Docker Desktop. At the bottom right of the window there's a button labeled Terminal. I press it, and a command pane opens along the bottom. I change into the project folder and start the stack with this command, because I want to see the first failure myself, in the same pane where I will later prove the fix.

```sh
docker compose up -d
```

Red text appears in the terminal: port is already allocated, and it names port 3000. That is the first fact I need: something already holds the port the dashboards use.
In the Containers list on the left, a new group named logvault has appeared. I open it with the small arrow at the left of its name. This group is my stack. The mongo row says Running, but the api row says Created, not Running. I click the api name to open its page, then the Logs tab along the top. It is empty. If my TypeScript had started and crashed, there would be a startup line, so my code is ruled out and the problem is the port.
To find who holds the port, I go back to the list and look at the Ports column. The row named logvault-api-legacy shows 3000 pointing to 80. That is the squatter. I click its name and open its Logs tab: only a few web-server startup lines and no request lines, so nothing is reading it. Then in its Inspect tab I scroll to the labels, which call it a deprecated, read-only version 1.4 API. That tells me it is safe to stop but worth keeping.
Judgment call 1: stop, remap or delete the legacy container. On screen: no requests in its logs, a deprecated label, and the incident note says the dashboards call port 3000. Remapping my api would break the dashboards. Deleting the legacy container can't be undone. So I stop it and keep it, because bringing it back is one button if I am wrong.
Back in the list, at the far right of the legacy row, in the Actions column, I press the square Stop icon. Its status changes to Exited. I return to the terminal and run the same command again, because I want to see what the next layer is.

```sh
docker compose up -d
```

Now the api row keeps switching to Restarting. I click the api name, open the Inspect tab and scroll to the State section: exit code 1 and a restart count that keeps rising. Exit code 1 means the application reported an error. I do not guess from that alone; I check the ordering first. I open the api's Logs tab, turn on the timestamp toggle in the log toolbar, and scroll to the very first line of the first attempt: the migrate command, stamped at one time. Then I click the mongo row, open its Logs tab, turn on timestamps, and find the line that says the seed restore is complete, and below it the final Waiting for connections from the real server, stamped later. The api's first attempt is earlier than mongo's ready line: the api begins work before the database is ready. On this run the client's five-second retry happened to cover the restore, so the api connected; that is luck, not ordering, and the api still restarts. There is a second failure behind this one; I will fix the ordering first, so that when the api fails again I know the failure is the data and not the database being unavailable.
Judgment call 2: why the api starts too early. On screen: the api's first log line is stamped before mongo's ready line, and the restart count is climbing. I won't add a sleep, because that only guesses the restore time, and a longer restart delay just slows the loop. The real fix is for mongo to announce it is ready, and for the api to wait for that.

2. VS Code: re-sequence startup
I switch to VS Code and open docker-compose.yml from the Explorer on the left. This file defines the services and the order Docker starts them, so it is where the race is fixed. I select the whole file and paste the re-sequenced version, because a partial paste into the wrong service can duplicate a key and silently drop the build and port settings.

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
    healthcheck:
      test: ['CMD', 'mongosh', '--quiet', '--eval', 'db.adminCommand({ ping: 1 }).ok']
      interval: 5s
      timeout: 5s
      retries: 12
      start_period: 30s
  api:
    build: ./api
    ports:
      - '3000:3000'
    environment:
      MONGO_URL: mongodb://mongo:27017/logvault
      PORT: '3000'
    depends_on:
      mongo:
        condition: service_healthy
    healthcheck:
      test: ['CMD', 'wget', '-qO-', 'http://localhost:3000/health']
      interval: 5s
      retries: 10
    restart: always
  log-shipper:
    build: ./shipper
    environment:
      API_URL: http://api:3000
      INTERVAL_MS: '10000'
    depends_on:
      api:
        condition: service_healthy
    restart: always
volumes:
  mongo-data:
  backups:
```

Judgment call 3: healthcheck timing. On screen is the time from mongo starting to accepting connections, about three seconds here. A thirty-second start period covers that with headroom for a cold machine, five-second checks are frequent enough, and twelve retries give mongo about a minute. Longer would hide a real failure; shorter would call a normal restore broken.
In the api service, depends_on now waits for mongo to be healthy, and the api has its own healthcheck on /health. The log shipper waits for a healthy api, because it posts to it. I save with Control S, because Docker reads the file from disk on the next command. Compose warns that the version key is obsolete. I am leaving it, because it is harmless and outside this incident.

3. Docker Desktop: the second failure
Back in Docker Desktop's terminal I run compose up again, because the ordering fix only matters if the stack actually starts.

```sh
docker compose up -d
```

In the Containers list, the status beside mongo reads starting, then Healthy, and only then does the api start. The ordering works. But the api exits again. I click the api name and open its Logs tab: the migration starts and then stops with an error beginning E11000, a duplicate key on an index called legacyId_1. The failure has moved from infrastructure into the data: the migration is inserting a record that already exists.
I could drop that index or catch the error and make it vanish, but that would hide duplicates instead of counting them, and this team can't lose records. So I press the square Stop icon on the api row in the Actions column to end the loop. The question now is whether fixing forward is safe. I need three numbers from MongoDB Compass: how many records are in each schema shape, how many are duplicated, and whether every old record can be converted.

4. MongoDB Compass: measure and decide
I switch to MongoDB Compass. On the New Connection screen I click the connection string field, paste this, and press the green Connect button. Compass reaches the container through the port published to my machine, so I am measuring the same database the api uses.

```text
mongodb://localhost:27017/logvault
```

In the left panel I expand logvault and select logs. The counter at the right of the toolbar reads 50,500 documents. Last night's report says 50,000, so something is duplicated.
In the filter bar at the top of the Documents tab I type this and press Find. The counter reads 30,000: the new shape.

```js
{ schemaVersion: 2 }
```

Now I filter for documents without that field, the old shape. The counter reads 20,500. Thirty thousand plus twenty thousand five hundred is the total, so the collection really is mixed.

```js
{ schemaVersion: { $exists: false } }
```

Next: do any old records already have a new copy? I open the Aggregations tab next to Documents, switch to the text view, paste this pipeline and run it. For each old record, it looks for a new record that points back to it.

```js
[{ $match: { schemaVersion: { $exists: false } } },
 { $lookup: { from: 'logs', localField: '_id', foreignField: 'legacyId', as: 'twin' } },
 { $match: { 'twin.0': { $exists: true } } },
 { $count: 'v1WithV2Twin' }]
```

The result is 500. That matches the E11000 error: the migration inserted the copies and was killed before deleting the originals. Before I trust deleting originals, I paste this second pipeline, which compares message and service in each pair.

```js
[{ $match: { schemaVersion: { $exists: false } } },
 { $lookup: { from: 'logs', localField: '_id', foreignField: 'legacyId', as: 'twin' } },
 { $unwind: '$twin' },
 { $match: { $expr: { $or: [ { $ne: ['$msg', '$twin.message'] }, { $ne: ['$svc', '$twin.service'] } ] } } },
 { $count: 'mismatched' }]
```

The result is empty, which for this pipeline means zero mismatches, so every copy is faithful.
Back in the Documents tab I filter for old records whose timestamp doesn't start with a date.

```js
{ schemaVersion: { $exists: false }, ts: { $not: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/ } }
```

The counter reads 40. I expand the first one, and its ts field says N/A.
Judgment call 4: fix forward or repair first. On screen: 500 twins and 40 unparseable timestamps. Fixing forward is only safe with zero twins and every old timestamp parseable. Both conditions fail, so I repair first.
Judgment call 5: the 40 bad timestamps. Deleting them loses records, and moving them to another collection hides them from every query. An ObjectId contains its creation time, so in the Aggregations tab I run this third pipeline, which shows that date next to the bad value.

```js
[{ $match: { schemaVersion: { $exists: false }, ts: { $not: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/ } } },
 { $project: { ts: 1, idDate: { $toDate: '$_id' } } },
 { $limit: 5 }]
```

The dates fall between January and June 2024, the same months as their neighbours. So I'll use that date as a fallback timestamp, mark each one as a fallback, and keep the original value in meta.

5. VS Code: replace the unsafe repair draft
I switch to VS Code and open scripts/repair-logs.js from the Explorer on the left. This is the script the mongo container will run from its read-only /scripts mount, so it is the file that actually touches the data. It holds a one-line fix pasted from the incident chat: delete every document without a schemaVersion. By my counts that is 20,500 documents, and 20,000 of them exist nowhere else. It would destroy forty percent of the data, so I select everything in the file and replace it with this script.

```js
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
```

Reading from the top: abort unless the count is exactly 50,500, because my measurements only apply to that state. Delete only old records that have a verified twin, and abort unless exactly 500 went. Convert the rest in place with one update: parse the date, fall back to the ObjectId time, map the level, rename the fields, remove the old ones. Last, reconcile to 50,000 with none old and 40 fallbacks, or throw, and record the run in an ops_reports collection.
Judgment call 6: repair strategy. On screen, the 500 twin pairs in Compass are exactly what a copy-then-delete migration leaves behind, so copying into a new collection would repeat the pattern. I convert in place. The update only matches old-shape records, so running it twice can't double-convert. I left out a default on the level mapping on purpose, so an unexpected level fails loudly. I save the file with Control S, because the container reads the host file through the mount on the next repair run.

6. VS Code: build the startup gate
The repair fixes today's data, but nothing stops this recurring, so I want the stack to refuse to boot on this kind of data. The gate is the part that turns today's measurement into a permanent rule.
Judgment call 7: where the gate lives. On screen, from earlier, is the api Restarting in Docker Desktop. A check inside the api would just exit and restart into the same loop, and a healthcheck only labels a container. So the gate is its own one-shot service with restart set to no. It runs once, exits with a code, and the api waits behind it.
In the Explorer I right-click the api/src folder, choose New File, and name it gate.ts. It has to live in src because the Dockerfile compiles src into dist, and the gate service runs dist/gate.js. It is a list of small named checks, each returning a value and what it expected, so adding a check later is one entry. I type the first check and paste the rest.

```ts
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
```

Judgment call 8: thresholds. C1 is a record floor of 50,000, at least and not equal, because the shipper keeps writing. But Compass showed 50,500, which is above that floor, so a count alone would pass on the broken data. That is why C2 to C5 check shape: every document is version 2, every timestamp is a real date, no duplicate legacyId, and the unique legacyId index exists.
Now I reopen docker-compose.yml and replace the whole file with the final version. It adds the schema-gate service, built from the api's Dockerfile with a different entrypoint, waiting for a healthy mongo, and never restarting. The api now waits for the gate with the condition service_completed_successfully, so it starts only if the gate exits with zero. I also change the api's restart policy from always to unless-stopped, and save.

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
    build: ./api
    ports:
      - '3000:3000'
    environment:
      MONGO_URL: mongodb://mongo:27017/logvault
      PORT: '3000'
    depends_on:
      mongo:
        condition: service_healthy
      schema-gate:
        condition: service_completed_successfully
    healthcheck:
      test: ['CMD', 'wget', '-qO-', 'http://localhost:3000/health']
      interval: 5s
      retries: 10
    restart: unless-stopped
  log-shipper:
    build: ./shipper
    environment:
      API_URL: http://api:3000
      INTERVAL_MS: '10000'
    depends_on:
      api:
        condition: service_healthy
    restart: always
volumes:
  mongo-data:
  backups:
```

I'm leaving migrate-on-boot alone: after the repair it does nothing, and changing it is its own ticket, LV-212.

7. Docker Desktop: predict, then watch the gate fail
Before touching the data, I predict the gate's output so you can check me. From Compass: C1 passes at 50,500; C2 and C3 fail at 20,500 each; C4 and C5 pass.
In Docker Desktop's terminal I run this. The build flag is there because the gate is new code that has to be inside the image.

```sh
docker compose up -d --build
```

The terminal prints a red line: dependency failed to start, schema-gate exited with code 1. In the Containers list, schema-gate says Exited in red, and the api and shipper rows aren't running. I click schema-gate and open its Logs tab. C1 says PASS at 50,500. C2 says FAIL at 20,500. C3 says FAIL at 20,500. C4 and C5 say PASS. That matches my prediction and Compass to the digit. The stack refuses to boot on this data, which is the first half of my proof.

8. Docker Desktop: backup, then repair
The gate failed for the reasons I predicted, so my measurements hold. The order now is: back up, verify the backup, repair, verify. In the Containers list I click the mongo container. In its Bind mounts tab, the scripts folder is mounted read-only, so the container can run my script but not change it, and the backups folder is a named volume that survives container removal. That is why the backup will outlive a recreate.
Then I open the Exec tab, a terminal inside this container, and type this.

```sh
mongodump --uri=mongodb://localhost:27017/logvault --archive=/backup/pre-repair-$(date +%F).archive.gz --gzip
```

It prints that it wrote 50,500 documents, matching Compass. I type this to list the backup folder, and the archive shows a real file size.

```sh
ls -lh /backup
```

Judgment call 9: verify the backup. On screen: the dump's count equals the Compass total, and the file isn't empty. I trust a backup when both are true, not because no error printed. The rollback is mongorestore with this archive plus the gzip and drop flags. I'm saying it, not running it.

```sh
mongorestore --uri=mongodb://localhost:27017 --gzip --drop --archive=/backup/pre-repair-YYYY-MM-DD.archive.gz
```

Now I run the repair from the same Exec tab.

```sh
mongosh mongodb://localhost:27017/logvault /scripts/repair-logs.js
```

The output reads: twins removed 500, converted 20,000, then before 50,500 and after 50,000, none left in the old shape, 40 fallback timestamps. Each matches a number I measured, and the script would have thrown if any hadn't.

9. MongoDB Compass: verify independently
I switch to Compass and press the refresh icon above the document list, because Compass caches the count. The counter reads 50,000. I filter for documents that aren't version 2, and it shows zero.

```js
{ schemaVersion: { $ne: 2 } }
```

Then I filter for the fallback marker. It shows 40, and when I expand one, its timestamp is a real date and the original bad value is kept in meta.

```js
{ 'meta.timestampSource': 'objectid-fallback' }
```

In the left panel, the ops_reports collection holds one record of this run.

10. Docker Desktop: full restart and final proof
Now the real proof: a clean boot with the gate in charge. In Docker Desktop's terminal I run compose down. I leave off the volumes flag, because removing the volume would just restore the original seed and prove nothing. Then I start everything again.

```sh
docker compose down
docker compose up -d
```

In the list, mongo reads Healthy. Schema-gate runs and ends Exited, this time in green: exit code zero. Then the api turns Healthy, and then the shipper starts. No row says Restarting. I click schema-gate and open its Logs tab: five lines, all PASS. That is the second half of my proof.
Last check, from the same terminal: I call the stats endpoint on port 3000, the dashboards' port, now served by the new api.

```sh
curl -s localhost:3000/stats
```

It reports legacy 0 and a total of at least 50,000. I wait about twenty seconds and run it again. The total went up, because the shipper writes new records, all in the new shape. That is also why the gate's floor is at least, not equal.

Epilogue
Commit and tag
Before I reflect, I leave the repo in a state the next person can build on. In VS Code I click the Source Control icon in the left activity bar. It lists my changed files: the compose file, the repair script and the new gate. I stage them with the plus icon beside Changes, type a message saying what and why, press the Commit button, and in the terminal I tag it.

```sh
git tag stable-2
```

Reflection
I switch to Docker Desktop. The list shows mongo and the api Healthy, schema-gate Exited in green, and the shipper Running. Against my criteria: the stack restarts cleanly, port 3000 is served by the new api, the legacy container is stopped, not deleted, fifty thousand records remain in the new schema, and the gate failed on the broken data before it passed on the repaired data.
The decision that mattered most was repair first versus fix forward, and it rested on two numbers: 500 twins and 40 bad timestamps. Resuming the migration would have crashed twice, or hidden duplicates. Measuring before choosing was the whole task.
What's still imperfect: the 40 fallback timestamps are approximations, though flagged and reversible. Migrate-on-boot is still in the entrypoint. And the gate's floor wouldn't notice a small loss once the total is above 50,000, so I'd add a check against the count recorded in ops_reports.
What I'd tell a junior: don't make the error go away, find out what it's counting. Read the exit code and the timestamps before changing anything. Back up, verify the backup by its count, and know the restore command before you repair. And verify a change from a different tool than the one that made it.
Next, from this tag: run the gate in CI on every deploy, make the migration idempotent, rehearse a restore from the backup, and monitor drift from ops_reports. Thanks for watching.
