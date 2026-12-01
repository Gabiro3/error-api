import { close, connect } from '../db';
import { up } from './002-logs-v2';

async function main(): Promise<void> {
  const db = await connect();
  await up(db);
  console.log('migrate: 002-logs-v2 complete');
}

main()
  .then(async () => {
    await close();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('migrate: failed:', err);
    await close();
    process.exit(1);
  });
