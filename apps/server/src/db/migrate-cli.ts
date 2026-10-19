import { DatabaseMigrator } from './migrator.js';
import { getDbPool, closeDbPool } from './pool.js';

async function main() {
  console.log('Running pending PostgreSQL migrations (§BE-02)...');
  const pool = getDbPool();
  const migrator = new DatabaseMigrator(pool);

  try {
    const result = await migrator.runPendingMigrations();
    if (result.applied.length === 0) {
      console.log(`Database is already up to date at version ${result.currentVersion}.`);
    } else {
      console.log(
        `Successfully applied migrations: ${result.applied.join(', ')}. Current version: ${result.currentVersion}`,
      );
    }
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  } finally {
    await closeDbPool();
  }
}

main();
