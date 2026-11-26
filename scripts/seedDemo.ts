/**
 * npm run seed:demo — fills the app's database with a demo shop.
 * Close the app first (or restart it afterwards) so it shows the new data.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ensureDevice } from '@/db/repos/deviceRepo';
import { todayDhaka } from '@/domain/dates';
import { createNodeDb } from '../tests/helpers/nodeDb';
import { fillDemoUses, seedDemo, seedSales } from './demoData';

const APP_ID = 'com.barakahstore.app';

function dataDir(): string {
  if (process.platform === 'darwin')
    return join(homedir(), 'Library', 'Application Support', APP_ID);
  if (process.platform === 'win32') {
    return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), APP_ID);
  }
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), APP_ID);
}

async function main() {
  const dir = dataDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const db = createNodeDb(join(dir, 'barakahstore.db'));
  try {
    const count = async (table: string) =>
      (await db.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0;
    // `-- --uses` only fills "used for" on demo medicines that lack it.
    if (process.argv.includes('--uses')) {
      const device = await ensureDevice(db, 'দোকানের পিসি');
      console.log(
        `Filled "used for" on ${await fillDemoUses(device.ctx)} medicines. Restart the app to see it.`,
      );
      return;
    }
    // `-- --sales` only adds demo sales to a shop that already has products.
    if (process.argv.includes('--sales')) {
      if ((await count('sales')) > 0 && !process.argv.includes('--force')) {
        console.log('This database already has sales. Nothing was added.');
        return;
      }
      const device = await ensureDevice(db, 'দোকানের পিসি');
      const sales = await seedSales(device.ctx, device.deviceCode, todayDhaka());
      console.log(`Demo sales added: ${sales}. Restart the app to see them.`);
      return;
    }
    if ((await count('products')) > 0 && !process.argv.includes('--force')) {
      console.log('This database already has products. Nothing was added.');
      console.log('To add the demo data anyway: npm run seed:demo -- --force');
      return;
    }
    const device = await ensureDevice(db, 'দোকানের পিসি');
    const summary = await seedDemo(device.ctx, todayDhaka());
    const sales = await seedSales(device.ctx, device.deviceCode, todayDhaka());
    console.log('Demo data added:', { ...summary, sales });
    console.log('Restart the app to see it.');
  } finally {
    db.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
