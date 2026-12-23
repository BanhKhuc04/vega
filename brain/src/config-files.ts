/**
 * Brief 0034 Y1–Y4: scenes.yaml and rules.yaml (brief 0043: and pc.yaml, the routines) edited on the admin page. The version in use lives in SQLite (config_files,
 * 20 kept per name, inside the encrypted backup); the YAML file of the repo (mounted read-only) is the original, used until
 * the page saves a version and again after "back to the repo's file". devices.yaml (the Zigbee book) is only shown: a wrong
 * edit there changes the MQTT topics Zigbee2MQTT uses.
 * Checking runs the same parsers as start-up (parseScenes, parseRules) and runs no action.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isSeq, parseDocument } from 'yaml';
import { doors, needsConfirm, plants } from './registry';
import type { Registry } from './registry';
import { parseRules } from './rules';
import type { Rule } from './rules';
import { parseScenes } from './scenes';
import { parsePc, routineCalls } from './routines';
import type { Scene } from './scenes';
import type { Store } from './store';

export const CONFIG_NAMES = ['scenes', 'rules', 'pc', 'devices'] as const;
export type ConfigName = (typeof CONFIG_NAMES)[number];
export type Editable = Exclude<ConfigName, 'devices'>;
export const MAX_CONFIG = 64 * 1024;

export const hashOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

export interface Touch {
  device: string;
  on: boolean | 'toggle';
  /** missing: not in the registry (yet); skipped: never switched (door, pump, or high risk in a rule); confirm: waits for "yes" */
  note?: 'missing' | 'skipped' | 'confirm';
}
export interface CheckResult {
  errors: { line: number | null; text: string }[];
  /** What each scene or rule would switch, without switching anything. */
  items: { name: string; when?: string; touches: Touch[] }[];
  warnings: string[];
}

/** Line (from 1) of each list item, so "scene 3: …" can say where it is. */
function itemLines(text: string): number[] {
  const doc = parseDocument(text);
  if (!isSeq(doc.contents)) return [];
  return doc.contents.items.map((it) => {
    const at = (it as { range?: [number, number, number] } | null)?.range?.[0];
    return at === undefined ? 0 : text.slice(0, at).split('\n').length;
  });
}

/** The parse errors with their line, and a dry run against the devices VEGAS knows now. */
export function checkConfig(name: Editable, text: string, registry: Registry): CheckResult {
  if (text.length > MAX_CONFIG) return { errors: [{ line: null, text: `longer than ${MAX_CONFIG / 1024} KB` }], items: [], warnings: [] };
  if (name === 'pc') {
    // brief 0043: each routine's steps, as words; a scene that does not exist is a warning (that step fails when run)
    const p = parsePc(text);
    const known = new Set(['sleep', 'focus']);
    const warnings = p.routines.flatMap((r) => r.steps.flatMap((s) => ('scene' in s && !known.has(s.scene) ? [`routine "${r.name}": scene "${s.scene}" is not built in (sleep, focus); fine if it is one of your scenes`] : [])));
    const items = p.routines.map((r) => ({ name: r.name, when: r.say.join(' · '), touches: routineCalls(r).map((c): Touch => ({ device: c.name === 'run_scene' ? `scene ${c.args.name}` : c.name === 'open' ? `open ${'app' in c.args ? c.args.app : 'start' in c.args ? c.args.start : ''}` : c.name === 'pc_close' ? `close ${c.args.app}` : c.name === 'pc_power' ? `pc ${c.args.action}` : c.name === 'pc_volume' ? ('level' in c.args ? `volume ${c.args.level}` : c.args.mute ? 'mute' : 'unmute') : 'air conditioner', on: true })) }));
    return { errors: p.errors.map((t) => ({ line: null, text: t })), items, warnings };
  }
  const parsed = name === 'scenes' ? parseScenes(text) : parseRules(text);
  const lines = parsed.errors.length ? itemLines(text) : [];
  const errors = parsed.errors.map((e) => {
    const n = /^(?:scene|rule) (\d+)/.exec(e)?.[1] ?? null;
    const yamlLine = /at line (\d+)/.exec(e)?.[1];
    return { line: n !== null ? (lines[Number(n) - 1] ?? null) || null : yamlLine ? Number(yamlLine) : null, text: e };
  });
  const isSwitch = (key: string) => {
    const d = registry.get(key);
    return d && d.on !== undefined && !doors(registry).includes(d) && !plants(registry).includes(d) ? d : null;
  };
  const warnings: string[] = [];
  if (name === 'scenes') {
    const items = (parsed as { scenes: Scene[] }).scenes.map((s) => ({
      name: s.name,
      touches: s.then.map((a): Touch => {
        const d = isSwitch(a.device);
        return { device: a.device, on: a.on, ...(!registry.get(a.device) ? { note: 'missing' as const } : !d ? { note: 'skipped' as const } : needsConfirm(d) && { note: 'confirm' as const }) };
      }),
    }));
    return { errors, items, warnings };
  }
  const rules = (parsed as { rules: Rule[] }).rules;
  const seen = new Set<string>();
  for (const r of rules) {
    if (seen.has(r.name)) warnings.push(`two rules are called "${r.name}"`);
    seen.add(r.name);
  }
  const items = rules.map((r) => {
    const w = r.when;
    const field = (['action', 'contact', 'presence', 'on'] as const).find((k) => w[k] !== undefined);
    return {
      name: r.name,
      when: w.at ? `at ${w.at}` : `${w.device} ${field}=${String(w[field!])}${w.between ? ` (${w.between})` : ''}`,
      touches: [r.then].flat().map((a): Touch => {
        const d = registry.get(a.device);
        // a rule never switches a high-risk device (rules.ts)
        return { device: a.device, on: a.on, ...(!d ? { note: 'missing' as const } : needsConfirm(d) && { note: 'skipped' as const }) };
      }),
    };
  });
  return { errors, items, warnings };
}

export interface ConfigFilesDeps {
  store: Store;
  registry: Registry;
  /** The repo's file of each name (RULES_FILE, SCENES_FILE, PC_FILE, DEVICES_FILE); null when not set. */
  files: Record<ConfigName, string | null>;
  /** Rebuilds the scenes or rules from this text, without a restart. */
  apply(name: Editable, text: string): void;
  log(msg: string): void;
  now?: () => number;
}

export class ConfigFiles {
  constructor(private readonly d: ConfigFilesDeps) {}

  /** The repo's file; '' when it is not set or cannot be read (start-up logs why). */
  repo(name: ConfigName): string {
    const f = this.d.files[name];
    if (!f) return '';
    try {
      return readFileSync(f, 'utf8');
    } catch {
      return '';
    }
  }

  /** The text in use and where it comes from. */
  current(name: ConfigName): { text: string; source: 'page' | 'repo'; ts: number | null; hash: string; file: string | null } {
    const v = name === 'devices' ? null : this.d.store.configFile(name);
    const page = v?.text != null;
    const text = page ? v.text! : this.repo(name);
    return { text, source: page ? 'page' : 'repo', ts: v?.ts ?? null, hash: hashOf(text), file: this.d.files[name] };
  }

  history(name: Editable): { id: number; ts: number; repo: boolean; hash: string; lines: number }[] {
    return this.d.store.configHistory(name).map((v) => ({ id: v.id, ts: v.ts, repo: v.text === null, hash: hashOf(v.text ?? this.repo(name)), lines: (v.text ?? '').split('\n').length }));
  }

  /** Saves a checked text: `base` is the hash of the text the page started from (another tab may have saved since). */
  save(name: Editable, text: string, base: string): { status: 200 | 409 | 422; check?: CheckResult } {
    if (base !== this.current(name).hash) return { status: 409 };
    const check = checkConfig(name, text, this.d.registry);
    if (check.errors.length) return { status: 422, check };
    this.put(name, text);
    return { status: 200, check };
  }

  /** An earlier version by id, or the repo's file; false when there is no such version. */
  restore(name: Editable, to: number | 'repo'): boolean {
    if (to === 'repo') return (this.put(name, null), true);
    const v = this.d.store.configHistory(name).find((x) => x.id === to);
    if (!v) return false;
    this.put(name, v.text);
    return true;
  }

  private put(name: Editable, text: string | null): void {
    this.d.store.saveConfigFile(name, text, (this.d.now ?? Date.now)());
    this.d.apply(name, text ?? this.repo(name));
    this.d.log(`[config] ${name} ${text === null ? 'back to the repo file' : 'saved from the admin page'}`);
  }
}
