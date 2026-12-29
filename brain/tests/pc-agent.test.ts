import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import { SYSTEM_COMMAND, deviceTopic } from '@vega/contract';
import { startBroker } from '../../tools/sim/src/broker';
import type { Broker } from '../../tools/sim/src/broker';
import { runSim } from '../../tools/sim/src/simlib';
import type { Sim } from '../../tools/sim/src/simlib';
import { loadConfig } from '../src/config';
import { startBrain } from '../src/service';
import type { Brain } from '../src/service';

/**
 * M5.2 integration: the real pc-agent (Python, openWakeWord "hey jarvis") reads a WAV instead of the microphone —
 * Piper saying "Hey Jarvis! … Bật đèn phòng khách." — against an in-process broker, simulator and brain. Speech to text is
 * on the PC (ear.transcribe), and CI has no Whisper or Zipformer model, so FAKE_EAR stands in for Whisper: it answers the
 * sentence and logs how much audio it got. Needs Python with pc-agent/requirements.txt: set PC_AGENT_PYTHON (CI does);
 * skipped otherwise.
 */
const PY = process.env.PC_AGENT_PYTHON;
const agentDir = fileURLToPath(new URL('../../pc-agent/', import.meta.url));
const FAKE_EAR = [
  'import sys, ear, main',
  'def fake(log=print):',
  '    def stt(audio):',
  '        print(f"fake ear: {len(audio)} samples", flush=True)',
  '        return "Bật đèn phòng khách."',
  '    return stt',
  'ear.whisper_stt = fake',
  "sys.argv = ['main.py', '--wav', 'fixtures/hey-jarvis-bat-den.wav']",
  'main.main()',
].join('\n');

describe.skipIf(!PY)('pc-agent end to end (WAV in place of the mic)', () => {
  let broker: Broker;
  let sim: Sim;
  let brain: Brain;
  let spy: MqttClient;
  let coreSpy: MqttClient;
  const seen: { topic: string; body: string }[] = [];
  const cores: string[] = [];

  beforeAll(async () => {
    broker = await startBroker({ port: 0, wsPort: -1 });
    const url = `mqtt://127.0.0.1:${broker.port}`;
    spy = mqtt.connect(url, { reconnectPeriod: 0 });
    await new Promise<void>((r) => spy.once('connect', () => r()));
    spy.on('message', (topic, p) => seen.push({ topic, body: p.toString() }));
    await spy.subscribeAsync(['vega/#']);
    // its own client: aedes may forward a retained publish after a later one from the same socket read (it stores it
    // first), and then drops it for a client that already got the later one. Only core states here, all retained, stay in order.
    coreSpy = mqtt.connect(url, { reconnectPeriod: 0 });
    coreSpy.on('message', (_t, p) => cores.push(p.toString()));
    await coreSpy.subscribeAsync('vega/desk/core/state');
    sim = await runSim({ url, intervalMs: 60_000, piIntervalMs: 60_000 });
    brain = startBrain(loadConfig({ MQTT_URL: url, BRAIN_DB: ':memory:', VOICE_PORT: '0' }));
  });

  afterAll(async () => {
    await brain?.stop();
    await sim?.stop();
    spy?.end(true);
    coreSpy?.end(true);
    await broker?.close();
  });

  it('wake word → recorded command → speech to text on the PC → command via voice → the relay switches → exit 0', async () => {
    const out: string[] = [];
    const code = await new Promise<number | null>((resolve) => {
      const p = spawn(PY!, ['-c', FAKE_EAR], {
        cwd: agentDir,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', MQTT_URL: `mqtt://127.0.0.1:${broker.port}`, VEGA_TTS_URL: '', HOTKEY: '' },
      });
      p.stdout.on('data', (d: Buffer) => out.push(d.toString()));
      p.stderr.on('data', (d: Buffer) => out.push(d.toString()));
      p.on('close', resolve);
    });
    const log = out.join('');
    expect(code, log).toBe(0);
    expect(log).toMatch(/\[ear\] whisper speech to text \(on this PC\)/);
    expect(log).toMatch(/heard: \d+ chars/); // lengths, never the words (finding 77)
    expect(log).toContain('VEGAS: answered, 22 chars'); // "Đã bật đèn phòng khách"
    expect(log).not.toContain('phòng khách');
    // the agent never sent the wake word itself, only the command: about 2 s of audio, not the whole 5.3 s file
    const samples = [...log.matchAll(/fake ear: (\d+) samples/g)].map((m) => Number(m[1]));
    expect(samples).toHaveLength(1);
    expect(samples[0]).toBeLessThan(16000 * 4);
    const command = seen.find((m) => m.topic === SYSTEM_COMMAND)!;
    expect(JSON.parse(command.body)).toMatchObject({ v: 1, text: 'Bật đèn phòng khách.', via: 'voice' });
    expect(JSON.parse(seen.filter((m) => m.topic === deviceTopic('livingroom', 'light', 'state')).at(-1)!.body).on).toBe(true);
    // the screen saw the agent's states, and its mic as on
    // (the simulator's own ESP "desk/core" also reports here, without a mic field)
    const states = cores.map((b) => JSON.parse(b) as { state: string; mic?: string }).filter((s) => s.mic);
    expect(states.map((s) => s.state)).toEqual(expect.arrayContaining(['listening', 'thinking', 'speaking']));
    expect(states.every((s) => s.mic === 'on')).toBe(true);
  }, 60_000);
});
