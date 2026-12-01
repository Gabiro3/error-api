import { NextFunction, Request, Response, Router } from 'express';
import { LogLevel, LogV2 } from '../models/log.v2';
import { getDb } from '../db';

const VALID_LEVELS: LogLevel[] = ['error', 'warn', 'info', 'debug'];

const router = Router();

router.post('/logs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const errors: string[] = [];

    const timestamp = parseTimestamp(body.timestamp);
    if (!timestamp) errors.push('timestamp must be a valid ISO-8601 date');

    if (typeof body.level !== 'string' || !VALID_LEVELS.includes(body.level as LogLevel)) {
      errors.push('level must be one of ' + VALID_LEVELS.join(', '));
    }
    if (typeof body.message !== 'string' || body.message.length === 0) {
      errors.push('message is required');
    }
    if (typeof body.service !== 'string' || body.service.length === 0) {
      errors.push('service is required');
    }

    const meta = body.meta ?? {};
    if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) {
      errors.push('meta must be an object');
    }

    if (errors.length > 0) {
      return res.status(400).json({ error: 'validation failed', details: errors });
    }

    const doc: LogV2 = {
      schemaVersion: 2,
      timestamp: timestamp as Date,
      level: body.level as LogLevel,
      message: body.message as string,
      service: body.service as string,
      meta: meta as Record<string, unknown>,
    };

    const result = await getDb().collection('logs').insertOne(doc);
    return res.status(201).json({ ...doc, _id: result.insertedId });
  } catch (err) {
    return next(err);
  }
});

router.get('/logs', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const filter: Record<string, unknown> = { schemaVersion: 2 };

    const { service, level, from, to, limit } = req.query;

    if (typeof service === 'string' && service.length > 0) {
      filter.service = service;
    }
    if (typeof level === 'string' && level.length > 0) {
      filter.level = level;
    }

    const fromDate = typeof from === 'string' ? parseTimestamp(from) : null;
    const toDate = typeof to === 'string' ? parseTimestamp(to) : null;
    if (fromDate || toDate) {
      const range: Record<string, Date> = {};
      if (fromDate) range.$gte = fromDate;
      if (toDate) range.$lte = toDate;
      filter.timestamp = range;
    }

    let parsedLimit = Number(limit);
    if (!Number.isFinite(parsedLimit) || parsedLimit <= 0) parsedLimit = 100;
    parsedLimit = Math.min(Math.floor(parsedLimit), 1000);

    const logs = await getDb()
      .collection('logs')
      .find(filter)
      .sort({ timestamp: -1 })
      .limit(parsedLimit)
      .toArray();

    return res.json(logs);
  } catch (err) {
    return next(err);
  }
});

function parseTimestamp(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string' && value.length > 0) {
    const ms = Date.parse(value);
    if (!Number.isNaN(ms)) return new Date(ms);
  }
  return null;
}

export default router;
