import { describe, expect, it } from 'vitest';
import { Store } from '../src/store';
import { seeded } from './seeded';

// Forgetting (findings 44, 44b, 44c), over generated memories where items hold each other's words ("họp" inside "họp nhóm
// thứ hai"), instead of the two fixed cases of store.test.ts: after "quên" no memory command keeps the forgotten words,
// unless a remaining item that holds them is in that command too; and every remaining item keeps its own "nhớ là" line.
// (An item edited on the admin page is finding 87, not covered here.)
const POOL = ['họp', 'họp nhóm', 'họp nhóm thứ hai', 'mẹ', 'sinh nhật mẹ 5/3', 'mẹ thích hoa hồng', 'Lan', 'Lan thích cà phê', 'cà phê', 'mật mã cửa là tên con mèo', 'wifi nhà bà', 'bà'];

describe('memory forget properties (seeded)', () => {
  it('forgetting one item never leaves its words alone in a memory command, and keeps every other item\'s own line', () => {
    const r = seeded(0x3e30);
    const wrong = new Set<string>();
    for (let run = 0; run < 200; run++) {
      const s = new Store(':memory:');
      const texts = [...new Set(Array.from({ length: r.int(2, 6) }, () => r.pick(POOL)))];
      const items = texts.map((text) => s.addMemory({ kind: 'fact', level: r.next() < 0.2 ? 'private' : 'normal', text, name: null, alias: null, pinned: false, created: 1, expires: null }));
      let n = 0;
      const log = (text: string, answer: string, tool: string) => s.logCommand({ id: `C-${++n}`, ts: 50 + n, text, origin: 'owner', path: 'local', answer, tools: [tool], llmCalls: 0 });
      // what the agent logs: a private item's command and answer are "(riêng tư)" (privacy.ts), a normal one verbatim
      for (const it of items) {
        if (it.level === 'private') log('(riêng tư)', '(riêng tư)', 'remember');
        else log(`nhớ là ${it.text}`, `Đã nhớ #${it.id}: ${it.text}.`, 'remember');
      }
      if (r.next() < 0.7) log('bạn nhớ gì về mình', items.filter((i) => i.level !== 'private').map((i) => `#${i.id} ${i.text}`).join(' · '), 'memory_list');
      log('bật đèn', 'Living room light on', 'set_device');
      const gone = r.pick(items);
      s.deleteMemory(gone.id);
      const left = s.lastCommands(100);
      const stay = items.filter((i) => i.id !== gone.id);
      for (const c of left) {
        const holds = c.text.includes(gone.text) || c.answer.includes(gone.text);
        const covered = stay.some((m) => m.text.includes(gone.text) && c.text.includes(m.text));
        if (holds && !covered && c.tools.some((t) => /remember|recall|memory_list/.test(t))) wrong.add(`[${texts.join(' | ')}] forget "${gone.text}": kept "${c.text}" → "${c.answer}"`);
      }
      for (const m of stay.filter((i) => i.level !== 'private')) if (!left.some((c) => c.text === `nhớ là ${m.text}`)) wrong.add(`[${texts.join(' | ')}] forget "${gone.text}": lost the line of "${m.text}"`);
      if (!left.some((c) => c.text === 'bật đèn')) wrong.add('a device command went');
      s.close();
    }
    expect([...wrong].sort()).toEqual([]);
  });
});
