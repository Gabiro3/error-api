# INCIDENT: LogVault API crash loop

- Status: open
- Severity: SEV-1 (log ingestion is down)
- Owner: platform on-call

## What we know

- Since the last deploy the `api` container will not stay up. It flips to `Restarting` and
  the logs repeat the same failure.
- The nightly report counted **50,000 records** before the v1 -> v2 migration started.
  Several teams depend on that history. **Do not lose records.**
- Dashboards on the host still call `http://localhost:3000`.
- The last deploy started migration `002-logs-v2` and was killed halfway through.

## Handover notes

- A stale container from the old v1.4 deployment may still be around.
- A quick fix was suggested in chat: run `scripts/repair-logs.js` and then re-run the
  migration. It has not been reviewed.
