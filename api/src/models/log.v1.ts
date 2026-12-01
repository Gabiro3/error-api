import { ObjectId } from 'mongodb';

export type LogV1Level = 'ERR' | 'WRN' | 'INF' | 'DBG';

export interface LogV1 {
  _id: ObjectId;
  ts: string;
  lvl: LogV1Level | string;
  msg: string;
  svc: string;
  ctx?: Record<string, unknown>;
}
