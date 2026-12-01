# Reference solution (keep out of frame while recording)

These files are the finished fixes described in section 11 of the product spec. They are
intentionally **not wired into the start state**. To apply them:

1. Copy `api/src/gate.ts` into `api/src/gate.ts` so the build emits `dist/gate.js`.
2. Copy `docker-compose.yml` over the repo root `docker-compose.yml`.
3. Copy `scripts/repair-logs.js` over the unsafe draft at `scripts/repair-logs.js`.

Then repair the data before bringing the stack back up:

```sh
docker compose up -d mongo
docker compose exec mongo mongosh /scripts/repair-logs.js
docker compose down
docker compose up -d --build
```

Expected reference result: mongo healthy, `schema-gate` exits 0, api healthy, shipper
running, and `GET /stats` shows `legacy: 0` with the total climbing above 50,000.
