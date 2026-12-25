/**
 * "Xong" and "Bỏ" in Hôm nay: the button says the sentence the owner would say (POST /api/command), 5 seconds after the press, so
 * a wrong one can be taken back. It is kept above the screens: going to another one changes nothing, closing the page sends it at once.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, errorText } from '../api';
import type { Lists, Reminder, StudyData } from '../api';

export type Kind = 'deadline' | 'reminder' | 'todo';
export interface Press {
  kind: Kind;
  id: number;
  title: string;
}
/** `wait`: can still be taken back; `sent`: gone from the page, whatever the last list says. */
export type Mark = 'wait' | 'sent';
export type Marked<T> = T & { mark?: Mark };
export interface Done {
  press: (p: Press) => void;
  /** Read out; shown too when it is `bad`. */
  note: { text: string; bad?: boolean };
  marked: <T extends { id: number }>(kind: Kind, list: T[]) => Marked<T>[];
}

const WAIT = 5000;
const LIST: Record<Kind, () => Promise<{ id: number }[]>> = {
  deadline: async () => (await api<StudyData>('/api/study')).deadlines,
  reminder: () => api<Reminder[]>('/api/reminders'),
  todo: async () => (await api<Lists>('/api/lists')).todo,
};

export function sentence({ kind, id, title }: Press): string {
  if (kind === 'deadline') return `xong hạn ${id}`;
  if (kind === 'reminder') return `huỷ nhắc ${id}`;
  const name = title.normalize('NFC');
  // "xong việc 5" is the fifth one, "xong 5" the one called "5"; one "rồi" at the end is not read as part of the name
  return `xong ${/^(?:số\s+)?#?\d+(?:\s+rồi)?$/iu.test(name) ? '' : 'việc '}${name}${/\srồi[.!\s]*$/iu.test(name) ? ' rồi' : ''}`;
}

/** `hold`: the brain waits for a yes, and any other sentence would cancel that. */
export function useDone(hold: boolean, changed: () => void): Done {
  const [marks, setMarks] = useState<Record<string, Mark | undefined>>({});
  const [note, setNote] = useState<Done['note']>({ text: '' });
  const waiting = useRef(new Map<string, { p: Press; timer: ReturnType<typeof setTimeout> }>());
  const now = useRef({ hold, changed });
  now.current = { hold, changed };

  const send = useCallback(async (key: string, leaving = false): Promise<void> => {
    const w = waiting.current.get(key);
    if (!w) return;
    clearTimeout(w.timer);
    if (now.current.hold && !leaving) {
      w.timer = setTimeout(() => void send(key), 500);
      return;
    }
    const there = async () => (await LIST[w.p.kind]()).some((x) => x.id === w.p.id);
    const mark = (m?: Mark) => setMarks((all) => ({ ...all, [key]: m }));
    let sent = false;
    try {
      // done meanwhile by voice or on the phone: a to-do goes by its name, which could then be read as another one's
      const still = leaving || (await there());
      if (waiting.current.get(key) !== w) return; // taken back, or sent by a page that closed
      waiting.current.delete(key);
      sent = true;
      mark('sent');
      if (still) {
        await api('/api/command', { method: 'POST', keepalive: true, body: JSON.stringify({ text: sentence(w.p) }) });
        if (await there()) throw new ApiError(`Em chưa làm được "${w.p.title}". Sếp thử lại giúp em.`);
      }
    } catch (e) {
      if (!sent && waiting.current.get(key) !== w) return; // taken back while asking
      waiting.current.delete(key);
      mark();
      setNote({ text: errorText(e), bad: true });
    }
    now.current.changed();
  }, []);

  useEffect(() => {
    const leave = () => {
      if (document.visibilityState === 'hidden') for (const key of [...waiting.current.keys()]) void send(key, true);
    };
    document.addEventListener('visibilitychange', leave); // a page that closes is hidden first
    return () => document.removeEventListener('visibilitychange', leave);
  }, [send]);

  const press = useCallback(
    (p: Press) => {
      const key = p.kind + p.id;
      const w = waiting.current.get(key);
      if (w) {
        clearTimeout(w.timer);
        waiting.current.delete(key);
      } else waiting.current.set(key, { p, timer: setTimeout(() => void send(key), WAIT) });
      setMarks((all) => ({ ...all, [key]: w ? undefined : 'wait' }));
      setNote({ text: w ? `Em giữ lại: ${p.title}.` : `Đã ghi nhận: ${p.title}. Sếp có 5 giây để hoàn tác.` });
    },
    [send],
  );
  return { press, note, marked: (kind, list) => list.map((x) => ({ ...x, mark: marks[kind + x.id] })) };
}
