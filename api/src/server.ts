import express, { NextFunction, Request, Response } from 'express';
import { config } from './config';
import { close, connect } from './db';
import healthRouter from './routes/health';
import logsRouter from './routes/logs';
import statsRouter from './routes/stats';

async function main(): Promise<void> {
  await connect();

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.use(healthRouter);
  app.use(logsRouter);
  app.use(statsRouter);

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'not found' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('unhandled error:', err);
    res.status(500).json({ error: 'internal server error' });
  });

  const server = app.listen(config.port, () => {
    console.log('api: listening on port ' + config.port);
  });

  const shutdown = async (signal: string) => {
    console.log('api: received ' + signal + ', shutting down');
    server.close();
    await close();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('api: failed to start:', err);
  process.exit(1);
});
