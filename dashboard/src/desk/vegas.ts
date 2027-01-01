/** The page's live link to VEGAS: the same data source, commands and answers as the dashboard (MQTT), kept as React state. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { api, errorText } from '../api';
import type { CommandDetail, CommandRow } from '../api';
import { createDataSource } from '../data/datasource';
import { emptySnapshot } from '../data/sample';
import type { Snapshot } from '../data/types';
import { asked, turns, where } from './turns';
import type { Turn, Where } from './turns';

/** A question the brain waits on (a Confirm card): "có" does it, "không" or time cancels it. */
export interface Ask {
  text: string;
  until: number;
}

const LATE = 30_000;

/** The time at this very render, and a render each second: just as the seconds left until `until` change, so a countdown never says more than is left. */
export function useNow(until: number | null | undefined): number {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const now = Date.now();
  const left = (until ?? 0) - now;
  // with the text, not after the paint: on a busy PC that is late
  useLayoutEffect(() => {
    const t = setTimeout(tick, left > 0 ? left % 1000 || 1000 : 1000);
    return () => clearTimeout(t);
  });
  return now;
}

export function useVegas() {
  const source = useMemo(() => createDataSource(undefined, undefined, { ...window.__VEGA__, idPrefix: 'APP' }), []);
  const [snap, setSnap] = useState<Snapshot>(() => emptySnapshot('mqtt'));
  const [list, act] = useReducer(turns, []);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [alarm, setAlarm] = useState<Ask | null>(null);
  const [logError, setLogError] = useState<string>();
  /** The brain's log has come once: an empty chat is known to be empty. */
  const [logged, setLogged] = useState(false);
  const [places, setPlaces] = useState<Record<string, Where>>({});
  /** Goes up with every answer: what the brain keeps (spending, reminders) may have changed. */
  const [answers, setAnswers] = useState(0);
  const said = useRef({ what: '', at: 0 });
  const looked = useRef(new Set<string>());
  const n = useRef(0);

  const load = useCallback(async () => {
    try {
      const rows = await api<CommandRow[]>('/api/commands?limit=100');
      act({ type: 'log', rows });
      setLogged(true);
      setLogError(undefined);
      // which AI wrote it: one more question per answer that used one, asked once
      for (const r of rows.filter((x) => x.origin === 'owner' && x.llmCalls > 0 && !looked.current.has(x.id)).slice(0, 30)) {
        looked.current.add(r.id);
        api<CommandDetail>(`/api/command?id=${encodeURIComponent(r.id)}`).then(
          (d) => setPlaces((p) => ({ ...p, [r.id]: where(d.usage) })),
          () => looked.current.delete(r.id),
        );
      }
    } catch (e) {
      setLogError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void load();
    if (source.kind === 'mock') return setSnap({ ...emptySnapshot('mqtt'), conn: 'offline' }); // no broker set: nothing is known, and nothing made up
    let again: ReturnType<typeof setTimeout>;
    let was = '';
    const off = [
      source.subscribe((s) => {
        setSnap(s);
        if (s.conn === 'live' && was && was !== 'live') void load(); // what was said while the link was down
        was = s.conn;
      }),
      source.onVoiceCommand((id, text) => act({ type: 'heard', id, text, ts: Date.now() })),
      source.onResult((id, text, extra) => {
        act({ type: 'answer', id, text, sources: extra.sources });
        const what = asked(text);
        if (what) {
          said.current = { what, at: Date.now() };
          setAsk((a) => a && { ...a, text: what });
        }
        setAnswers((x) => x + 1);
        clearTimeout(again);
        again = setTimeout(() => void load(), 500); // the brain logs the command just after it answers
      }),
      source.onAnnounce((text) => act({ type: 'said', id: `said-${Date.now()}-${n.current++}`, text, ts: Date.now() })),
      source.onScene((s) => {
        // an urgent card (contract v30); a health problem has its own line, which knows when it is over
        if (s.scene === 'alert' && s.level === 'high' && !s.id?.startsWith('health-')) {
          const until = (s.ts ? Date.parse(s.ts) : Date.now()) + (s.ttl ?? 600) * 1000;
          if (until > Date.now()) setAlarm({ text: s.data?.error || s.data?.title || 'Em có một việc khẩn cần báo sếp.', until });
        }
        if (s.scene !== 'alert' || !s.data?.confirm) return setAsk(null);
        const now = Date.now();
        const text = now - said.current.at < 3000 ? said.current.what : s.data.error || s.data.title || 'việc sếp vừa nhờ';
        setAsk({ text, until: (s.ts ? Math.min(Date.parse(s.ts), now) : now) + (s.ttl ?? 30) * 1000 });
      }),
    ];
    source.start();
    return () => {
      clearTimeout(again);
      off.forEach((f) => f());
      source.stop();
    };
  }, [source, load]);

  useEffect(() => {
    if (!ask) return;
    const t = setTimeout(() => setAsk(null), Math.max(0, ask.until - Date.now()));
    return () => clearTimeout(t);
  }, [ask]);

  useEffect(() => {
    if (!alarm) return;
    const t = setTimeout(() => setAlarm(null), Math.max(0, alarm.until - Date.now()));
    return () => clearTimeout(t);
  }, [alarm]);

  /** Sends a command; false when it could not be sent (the caller keeps the text). */
  const send = useCallback(
    (text: string): boolean => {
      const clean = text.trim();
      if (!clean) return false;
      const id = source.kind === 'mqtt' ? source.sendCommand(clean) : null;
      act({ type: id ? 'sent' : 'failed', id: id ?? `fail-${Date.now()}`, text: clean, ts: Date.now() });
      if (id) setTimeout(() => act({ type: 'late', id }), LATE);
      return !!id;
    },
    [source],
  );
  const answer = useCallback(
    (yes: boolean) => {
      if (send(yes ? 'có' : 'không')) setAsk(null);
    },
    [send],
  );
  return { snap, turns: list, places, logError, logged, ask, answer, alarm, seen: () => setAlarm(null), send, answers };
}
export type Vegas = ReturnType<typeof useVegas>;
export type { Turn };
