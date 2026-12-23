/**
 * `npm run sim`: virtual devices that publish to a broker following packages/contract.
 *   MQTT_URL=mqtt://localhost:1883 npm run sim        (default; or ws://localhost:9001)
 *   npm run sim -- --url mqtt://pi.local:1883 --user vega --pass secret
 *   npm run sim -- --initial-ci fail                  start with one failing build
 * Includes the plant waterer and the door lock (brief 0025).
 *   npm run sim -- --zigbee                           also a fake Zigbee2MQTT (M2, the devices of infra/pi/devices.yaml)
 *   npm run sim -- --pc                               also a fake PC answering pc_open and pc_query (brief 0040); never with a real pc-agent
 * Type the commands of SIM_HELP on stdin while it runs (`kill zigbee2mqtt` drops the fake bridge).
 */
import { createInterface } from 'node:readline';
import { SIM_HELP, runSim, simCommand } from './simlib';

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const url = opt('url') ?? process.env.MQTT_URL ?? 'mqtt://localhost:1883';
const initialCi = (opt('initial-ci') ?? 'pass') as 'none' | 'pass' | 'fail';

const sim = await runSim({
  url,
  username: opt('user') ?? process.env.MQTT_USER,
  password: opt('pass') ?? process.env.MQTT_PASS,
  intervalMs: Number(opt('interval') ?? 2000),
  initialCi,
  esp: true,
  zigbee: args.includes('--zigbee'),
  pc: args.includes('--pc'),
  log: (m) => console.log(m),
}).catch((e: Error) => {
  console.error(`[sim] cannot connect to ${url}: ${e.message}`);
  console.error('      start a broker first: npm run broker  (or docker compose -f infra/docker-compose.dev.yml up)');
  process.exit(1);
});

console.log(`[sim] ${sim.deviceKeys.length} virtual devices online via ${url}`);
console.log(`[sim] stdin: ${SIM_HELP}   devices: ${sim.deviceKeys.join(', ')}`);
createInterface({ input: process.stdin }).on('line', (line) => simCommand(sim, line));
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void sim.stop().then(() => process.exit(0)));
