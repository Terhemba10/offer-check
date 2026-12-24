import { startLocalDb } from '../scripts/local-db.mjs';

// Uses TEST_DATABASE_URL if given; otherwise a throwaway PostgreSQL inside this folder.
export default async function setup() {
  if (process.env.TEST_DATABASE_URL) return;
  const pg = await startLocalDb({ dir: '.localdb-test', port: 54330 });
  process.env.TEST_DATABASE_URL = 'postgres://offercheck:offercheck@127.0.0.1:54330/offercheck';
  return async () => {
    await pg.stop();
  };
}
