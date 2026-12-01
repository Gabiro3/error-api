import { LogV1 } from '../models/log.v1';

// Legacy CSV export. Kept around from the v1 service; no longer wired to a route.
export function toCsv(rows: LogV1[]): string {
  const header = 'ts,lvl,msg,svc';
  const lines = rows.map((row) => [row.ts, row.lvl, escape(row.msg), row.svc].join(','));
  return [header, ...lines].join('\n');
}

function escape(value: string): string {
  return '"' + String(value).replace(/"/g, '""') + '"';
}
