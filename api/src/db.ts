import { Db, MongoClient } from 'mongodb';
import { config } from './config';

let client: MongoClient | null = null;
let db: Db | null = null;

export async function connect(): Promise<Db> {
  if (db) return db;

  client = new MongoClient(config.mongoUrl, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  db = client.db();
  return db;
}

export function getDb(): Db {
  if (!db) throw new Error('Database is not connected');
  return db;
}

export async function close(): Promise<void> {
  if (client) {
    await client.close();
  }
  client = null;
  db = null;
}
