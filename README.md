# LogVault API (v1)

Internal log ingestion service. Application teams POST log records and dashboards query
them by service, level and time range.

> Last updated: 2023-11-02

## Stack

- Node.js 16
- MongoDB 4.4
- `docker-compose` (v1)

## Document shape

```js
{
  _id: ObjectId('...'),
  ts: '2024-03-11T09:14:22.481Z',
  lvl: 'ERR',
  msg: 'payment webhook timeout',
  svc: 'billing',
  ctx: { req: 'a91f' }
}
```

`lvl` is one of `ERR`, `WRN`, `INF`, `DBG`. `ts` is an ISO-8601 string.

## Endpoints

| Method and path | Behavior |
| --- | --- |
| `POST /api/v1/logs` | Insert one log record. |
| `GET /api/v1/logs?service=&level=&from=&to=` | Query records, newest first. |
| `GET /healthz` | Liveness probe. |

## Running locally

```sh
docker-compose up -d
cd api
npm start
```

The API defaults to port `8080`. MongoDB is configured with `MONGO_URI`
(`mongodb://localhost:27017/logvault`).

## Database helpers

```sh
npm run db:migrate     # apply pending migrations
npm run db:seed        # load local fixtures
```
