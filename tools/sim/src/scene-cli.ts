/**
 * `npm run scene -- …` (usage in scene.ts). Its own file, like broker-cli.ts: comparing import.meta.url with argv[1]
 * never matched on Windows or in a folder with a space, so the command printed nothing and exited 0.
 */
import { UI_SCENE } from '@vega/contract';
import { buildPayload, parseArgs, publishScene } from './scene';

try {
  const a = parseArgs(process.argv.slice(2));
  const payload = buildPayload(a);
  await publishScene(a, payload);
  console.log(`[scene] published "${a.name}" to ${a.url} (${UI_SCENE}, retained, ${payload.length} bytes)`);
} catch (e) {
  console.error(`[scene] ${(e as Error).message}`);
  process.exit(1);
}
