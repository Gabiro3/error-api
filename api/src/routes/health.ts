import { Request, Response, Router } from 'express';
import { getDb } from '../db';

const router = Router();

router.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok' });
});

router.get('/ready', async (_req: Request, res: Response) => {
  try {
    await getDb().command({ ping: 1 });
    res.status(200).json({ status: 'ready' });
  } catch (err) {
    res.status(503).json({ status: 'not ready', error: (err as Error).message });
  }
});

export default router;
