import { ObjectId } from 'mongodb';

export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

export interface LogV2 {
  _id?: ObjectId;
  schemaVersion: 2;
  legacyId?: ObjectId;
  timestamp: Date;
  level: LogLevel;
  message: string;
  service: string;
  meta: Record<string, unknown>;
}

export const LEVELS: Record<string, LogLevel> = {
  ERR: 'error',
  WRN: 'warn',
  INF: 'info',
  DBG: 'debug',
};
