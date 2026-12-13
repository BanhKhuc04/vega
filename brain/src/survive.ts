/**
 * A guard for the brain's own bookkeeping outside the command queue (MQTT handlers, timers): a full disk or a broken page
 * throws on every write, and an uncaught throw or rejection would restart-loop the brain (finding 108). Each place logs
 * once per message until it works again, so two places failing on every tick do not take turns filling the log, and a
 * second episode weeks later is logged again; the house runs on.
 */
export function surviving(log: (msg: string) => void): (where: string, f: () => unknown) => void {
  const last = new Map<string, string>();
  return (where, f) => {
    const fail = (e: unknown) => {
      const m = e instanceof Error ? e.message : String(e);
      if (last.get(where) !== m) log(`[brain] ${where}: ${m} (still running)`);
      last.set(where, m);
    };
    try {
      const r = f();
      if (r instanceof Promise) r.then(() => last.delete(where), fail);
      else last.delete(where);
    } catch (e) {
      fail(e);
    }
  };
}
