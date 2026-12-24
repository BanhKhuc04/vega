import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DASHBOARD_SUBSCRIPTIONS, SYSTEM_PC_SUMMARY, SYSTEM_PC_CLOSE, SYSTEM_PC_CLOSE_RESULT, SYSTEM_PC_OPEN_RESULT, SYSTEM_PC_QUERY, SYSTEM_PC_QUERY_RESULT, SYSTEM_PC_STATE, SYSTEM_PC_VOLUME, SYSTEM_PC_VOLUME_RESULT, eventTopic } from '@vega/contract';

/** Does MQTT filter `f` (with + and #) match topic `t`. */
const matches = (f: string, t: string): boolean => {
  const a = f.split('/');
  const b = t.split('/');
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '#') return true;
    if (i >= b.length || (a[i] !== '+' && a[i] !== b[i])) return false;
  }
  return a.length === b.length;
};

/** infra/pi/mosquitto/acl as user -> [access, topic][]: what the broker on the Pi enforces. */
function acl(): Map<string, [string, string][]> {
  const users = new Map<string, [string, string][]>();
  let user = '';
  for (const line of readFileSync(new URL('../../infra/pi/mosquitto/acl', import.meta.url), 'utf8').split(/\r?\n/)) {
    const m = /^(user|topic)\s+(\S+)(?:\s+(\S+))?$/.exec(line.trim());
    if (!m) continue;
    if (m[1] === 'user') users.set((user = m[2]!), []);
    else users.get(user)!.push(m[3] ? [m[2]!, m[3]] : ['readwrite', m[2]!]);
  }
  return users;
}

describe('MQTT ACL: one user per ESP board', () => {
  const users = acl();

  it('has no shared board user any more', () => {
    expect(users.has('device')).toBe(false);
  });

  it.each(['plant', 'door', 'ac'])('%s writes and reads only topics with its own id', (board) => {
    const rules = users.get(board)!;
    expect(rules.length).toBeGreaterThan(0);
    for (const [access, topic] of rules) expect(topic, `${access} ${topic}`).toMatch(new RegExp(`^vega/\\+/${board}/(state|meta|availability|event|diag|set)$`));
    // a board never writes its own commands; only the brain does
    expect(rules).toContainEqual(['read', `vega/+/${board}/set`]);
    expect(rules.filter(([a, t]) => t.endsWith('/set') && a !== 'read')).toEqual([]);
  });

  it('no user but the brain may write a device command', () => {
    for (const [user, rules] of users) {
      if (user === 'brain') continue;
      expect(rules.filter(([a, t]) => a !== 'read' && /^vega\/[^/]+\/[^/]+\/set$/.test(t)), user).toEqual([]);
    }
  });
});

describe('MQTT ACL: what the PC says stays between pc-agent and the brain (brief 0040)', () => {
  const users = acl();
  const reads = (user: string) => users.get(user)!.filter(([a]) => a !== 'write').map(([, t]) => t);

  it('the dashboard user reads every topic it subscribes to, filter for filter', () => {
    for (const f of DASHBOARD_SUBSCRIPTIONS) expect(reads('ui'), f).toContain(f);
  });

  it.each([SYSTEM_PC_QUERY_RESULT, SYSTEM_PC_OPEN_RESULT, SYSTEM_PC_QUERY])('only the brain and pc-agent read %s', (topic) => {
    const readers = [...users.keys()].filter((u) => reads(u).some((f) => matches(f, topic)));
    expect(readers.sort()).toEqual(topic === SYSTEM_PC_QUERY ? ['agent', 'brain'] : ['brain']);
  });

  it('pc-agent reads the questions and writes the answers, nothing more about them', () => {
    expect(users.get('agent')).toEqual(expect.arrayContaining([['read', SYSTEM_PC_QUERY], ['write', SYSTEM_PC_QUERY_RESULT]]));
  });

  it('pc-agent reads what the brain announces, to show the reminders, and cannot announce', () => {
    expect(users.get('agent')).toContainEqual(['read', eventTopic('announce')]);
    expect(users.get('agent')!.some(([a, f]) => a !== 'read' && matches(f, eventTopic('announce')))).toBe(false);
  });

  it('v24: pc-agent says it runs, reads close and volume orders, writes their answers; only the brain writes the orders', () => {
    expect(users.get('agent')).toEqual(expect.arrayContaining([['write', SYSTEM_PC_STATE], ['read', SYSTEM_PC_CLOSE], ['write', SYSTEM_PC_CLOSE_RESULT], ['read', SYSTEM_PC_VOLUME], ['write', SYSTEM_PC_VOLUME_RESULT]]));
    for (const topic of [SYSTEM_PC_CLOSE, SYSTEM_PC_VOLUME]) {
      const writers = [...users.keys()].filter((u) => users.get(u)!.some(([a, f]) => a !== 'read' && matches(f, topic)));
      expect(writers, topic).toEqual(['brain']);
    }
    for (const topic of [SYSTEM_PC_STATE, SYSTEM_PC_CLOSE_RESULT, SYSTEM_PC_VOLUME_RESULT]) {
      const readers = [...users.keys()].filter((u) => reads(u).some((f) => matches(f, topic)));
      expect(readers, topic).toEqual(['brain']);
    }
  });

  it('v25: only the brain writes pc_summary; the screens (ui) read it, pc-agent does not', () => {
    const writers = [...users.keys()].filter((u) => users.get(u)!.some(([a, f]) => a !== 'read' && matches(f, SYSTEM_PC_SUMMARY)));
    expect(writers).toEqual(['brain']);
    expect(reads('ui')).toContain(SYSTEM_PC_SUMMARY);
    expect(reads('agent').some((f) => matches(f, SYSTEM_PC_SUMMARY))).toBe(false);
  });

  it('the matcher used here', () => {
    expect(matches('vega/+/+/state', 'vega/system/ops/state')).toBe(true);
    expect(matches('vega/+/+/state', SYSTEM_PC_QUERY_RESULT)).toBe(false);
    expect(matches('vega/#', SYSTEM_PC_QUERY_RESULT)).toBe(true);
    expect(matches('vega/system/events/+', 'vega/system/events')).toBe(false);
  });
});
