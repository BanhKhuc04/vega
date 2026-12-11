/**
 * Rules (M2, brief 0021): "when → then" in YAML (infra/pi/rules.yaml), run by the brain with no internet. A rule fires when
 * a device field changes to the value it waits for (a button's `action` fires on every press), optionally only inside a
 * time window, or once a day at `at: "HH:MM"` (M16), and switches devices. High-risk devices are never switched by a rule:
 * they need the owner on screen.
 */
import { parse } from 'yaml';
import { z } from 'zod';
import type { Registry } from './registry';
import { needsConfirm } from './registry';

const device = z.string().regex(/^[a-z0-9_-]+\/[a-z0-9_-]+$/, 'expected room/id');
const HHMM = '([01]\\d|2[0-3]):[0-5]\\d';
export const TRIGGERS = ['action', 'contact', 'presence', 'on'] as const;
export type Trigger = (typeof TRIGGERS)[number];

const when = z
  .object({
    device: device.optional(),
    action: z.string().min(1).max(40).optional(),
    contact: z.enum(['open', 'closed']).optional(),
    presence: z.boolean().optional(),
    on: z.boolean().optional(),
    /** Local time window `HH:MM-HH:MM`, may cross midnight. */
    between: z.string().regex(new RegExp(`^${HHMM}-${HHMM}$`), 'expected "HH:MM-HH:MM"').optional(),
    /** Once a day at this local time (M16), instead of a device. */
    at: z.string().regex(new RegExp(`^${HHMM}$`), 'expected "HH:MM"').optional(),
  })
  .strict()
  .refine((w) => {
    const n = TRIGGERS.filter((k) => w[k] !== undefined).length;
    return w.at !== undefined ? !w.device && !w.between && n === 0 : !!w.device && n === 1;
  }, 'needs a device with exactly one of action, contact, presence, on; or at: "HH:MM" alone');
export const action = z.object({ device, on: z.union([z.boolean(), z.literal('toggle')]), for_min: z.number().int().min(1).max(720).optional() }).strict();
export const rule = z.object({ name: z.string().min(1).max(80), when, then: z.union([action, z.array(action).min(1).max(8)]) }).strict();
export type Rule = z.infer<typeof rule>;

/** A YAML list of rules. Bad rules are reported and left out; the others still run. */
export function parseRules(text: string): { rules: Rule[]; errors: string[] } {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (e) {
    return { rules: [], errors: [`not valid YAML: ${(e as Error).message}`] };
  }
  if (doc === null || doc === undefined) return { rules: [], errors: [] };
  if (!Array.isArray(doc)) return { rules: [], errors: ['the file must be a list of rules'] };
  const rules: Rule[] = [];
  const errors: string[] = [];
  doc.forEach((raw: unknown, i) => {
    const r = rule.safeParse(raw);
    if (r.success) return void rules.push(r.data);
    const name = (raw as { name?: unknown } | null)?.name;
    errors.push(`rule ${i + 1}${typeof name === 'string' ? ` "${name}"` : ''}: ${r.error.issues.map((x) => `${x.path.join('.') || 'rule'} ${x.message}`).join('; ')}`);
  });
  return { rules, errors };
}

/** Is local time `now` inside `HH:MM-HH:MM` (end excluded)? */
export function inWindow(window: string, now: number): boolean {
  const [s, e] = window.split('-').map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  const d = new Date(now);
  const m = d.getHours() * 60 + d.getMinutes();
  return s! <= e! ? m >= s! && m < e! : m >= s! || m < e!;
}

export interface RulesDeps {
  registry: Registry;
  setDevice(room: string, id: string, on: boolean): void;
  log(msg: string): void;
  now?: () => number;
}

export class Rules {
  private readonly last = new Map<string, string | boolean>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Day on which each `at` rule last fired, so it fires once even when ticks come closer than a minute (or the rules are replaced). */
  private readonly fired = new Map<string, string>();

  constructor(
    readonly rules: Rule[],
    private readonly d: RulesDeps,
  ) {
    // a brain restarted inside a rule's minute may have run it already. A toggle would undo itself, so it waits for
    // tomorrow; on/off runs again (twice is harmless, and a boot at 07:00:xx must not lose the wake-up light)
    this.tick(false);
  }

  /** A device field as it is now. Fires the rules waiting for it when it changed (`action`: on every press). */
  feed(key: string, field: Trigger, value: string | boolean): void {
    if (field !== 'action') {
      const k = `${key} ${field}`;
      const prev = this.last.get(k);
      this.last.set(k, value);
      // the first value seen (a retained state after a restart) is where we start, not a change
      if (prev === undefined || prev === value) return;
    }
    const now = (this.d.now ?? Date.now)();
    for (const r of this.rules) if (r.when.device === key && r.when[field] === value && (!r.when.between || inWindow(r.when.between, now))) this.run(r);
  }

  /** Every 30 s: fires the `at` rules whose minute it is (`run` false: only marks the toggle rules fired, runs nothing). */
  tick(run = true): void {
    const d = new Date((this.d.now ?? Date.now)());
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const day = d.toDateString();
    const seen = new Map<string, number>();
    for (const r of this.rules) {
      // by name, so a re-saved rule does not fire twice; the count keeps two rules of one name and time apart
      const base = `${r.name} ${r.when.at}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const k = `${base} #${n}`;
      if (r.when.at !== hhmm || this.fired.get(k) === day) continue;
      if (!run && ![r.then].flat().some((a) => a.on === 'toggle')) continue;
      this.fired.set(k, day);
      if (run) this.run(r);
    }
  }

  /** New rules in place of the old ones (brief 0034: saved on the admin page); `for_min` timers already running keep going. */
  replace(next: Rule[]): void {
    this.rules.splice(0, this.rules.length, ...next);
  }

  private run(r: Rule): void {
    this.d.log(`[rules] ${r.name}`);
    for (const a of [r.then].flat()) {
      const dev = this.d.registry.get(a.device);
      if (!dev) {
        this.d.log(`[rules] ${r.name}: no device ${a.device} (yet), skipped`);
        continue;
      }
      if (needsConfirm(dev)) {
        this.d.log(`[rules] ${r.name}: ${a.device} is not risk: low, a rule cannot switch it`);
        continue;
      }
      if (a.on === 'toggle' && dev.on === undefined) {
        this.d.log(`[rules] ${r.name}: ${a.device} has no state yet, cannot toggle, skipped`);
        continue;
      }
      const on = a.on === 'toggle' ? !dev.on : a.on;
      this.d.setDevice(dev.room, dev.id, on);
      clearTimeout(this.timers.get(dev.key));
      this.timers.delete(dev.key);
      // shortcut: the timer lives in memory and also undoes a manual switch made meanwhile; persist it if that bites
      if (a.for_min) this.timers.set(dev.key, setTimeout(() => (this.timers.delete(dev.key), this.d.setDevice(dev.room, dev.id, !on)), a.for_min * 60_000));
    }
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}
