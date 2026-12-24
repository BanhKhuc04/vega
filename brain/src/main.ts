import { loadConfig, offNotes } from './config';
import { withPageConfig } from './modules';
import { Store } from './store';
import { startBrain } from './service';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';

// Node 22 gives each address 250 ms to connect; from the Pi, Telegram takes 247-268 ms, so fetch failed with ETIMEDOUT about half the time
setDefaultAutoSelectFamilyAttemptTimeout(2000);

try {
  process.loadEnvFile(); // `.env` in the working directory, if any; never overrides the real environment
} catch {
  // no .env: settings come from the environment (compose, brain.env)
}
// non-secret settings saved on the admin page (brief 0034 M3) go through the same checks as brain.env
const db = new Store(process.env.BRAIN_DB || 'brain.db');
const cfg = loadConfig(withPageConfig(process.env, db.settings()));
db.close();
const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);
for (const w of cfg.warnings) log(`[brain] config: ${w}`);
for (const w of offNotes(cfg)) log(`[brain] warning: ${w}`);
log(`[brain] LLM router=${cfg.tasks.router ?? 'none'} chat=${cfg.tasks.chat ?? 'none'} · budget $${cfg.budgetUsdDay}/day · db ${cfg.dbPath}`);

const brain = startBrain(cfg, { log });
process.on('exit', () => brain.store.close()); // a crash too: what the disk has not taken yet is still written
const stop = () => void brain.stop().then(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
