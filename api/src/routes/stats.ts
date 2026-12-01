import { NextFunction, Request, Response, Router } from 'express';
import { getDb } from '../db';

const router = Router();

router.get('/stats', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const logs = getDb().collection('logs');

    const [total, schemaV2, legacy, latest] = await Promise.all([
      logs.countDocuments({}),
      logs.countDocuments({ schemaVersion: 2 }),
      logs.countDocuments({ schemaVersion: { $ne: 2 } }),
      logs.find<{ timestamp: Date }>({ timestamp: { $type: 'date' } }).sort({ timestamp: -1 }).limit(1).toArray(),
    ]);

    res.json({
      total,
      schemaV2,
      legacy,
      latestTimestamp: latest[0]?.timestamp ?? null,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
