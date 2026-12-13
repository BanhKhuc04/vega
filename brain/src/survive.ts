/** A place that keeps failing the same way is logged again after this long: a second episode weeks later is not silent. */
const AGAIN_MS = 3_600_000;

/**
 * A guard for the brain's own bookkeeping outside the command queue (MQTT handlers, timers): a full disk or a broken page
 * throws on every write, and an uncaught throw or rejection would restart-loop the brain (finding 108). Each place logs a
 * new message at once and the same one at most hourly, so two places failing on every tick do not take turns filling the
 * log. Not cleared on success: a place that writes only now and then (a 5-min readings bucket) succeeds in between.
 */
export function surviving(log: (msg: string) => void, now: () => number = Date.now): (where: string, f: () => unknown) => void {
  const last = new Map<string, { m: string; at: number }>();
  return (where, f) => {
    const fail = (e: unknown) => {
      const m = e instanceof Error ? e.message : String(e);
      const prev = last.get(where);
      if (prev?.m === m && now() - prev.at < AGAIN_MS) return;
      log(`[brain] ${where}: ${m} (still running)`);
      last.set(where, { m, at: now() });
    };
    try {
      const r = f();
      if (r instanceof Promise) r.catch(fail);
    } catch (e) {
      fail(e);
    }
  };
}
