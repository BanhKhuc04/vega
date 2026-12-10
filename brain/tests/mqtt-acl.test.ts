import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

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
