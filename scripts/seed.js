import { seed } from '../src/seed-data.js';
import { closeDatabase } from '../src/db.js';

try {
  await seed();
} catch (error) {
  console.error('[seed] falhou:', error.message);
  process.exitCode = 1;
} finally {
  closeDatabase();
}
