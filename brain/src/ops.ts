/**
 * Restarting a container from the admin page (brief 0034 O1–O4): the brain has no Docker socket, so it asks infra/pi/ops.sh on the
 * host over MQTT and waits for its answer. Only the admin page's route calls this, after the owner confirmed; no AI tool can.
 */
import { randomUUID } from 'node:crypto';
import { OPS_SERVICES, PAYLOAD_VERSION, SYSTEM_OPS, opsOrder, opsResult, opsState } from '@vega/contract';
import type { OpsResult, OpsService, OpsState } from '@vega/contract';

export const isOpsService = (s: unknown): s is OpsService => (OPS_SERVICES as readonly unknown[]).includes(s);

export class Ops {
  /** What ops.sh last said about itself (retained); null = never seen: not installed. */
  state: OpsState | null = null;
  private readonly waiting = new Map<string, (r: OpsResult | null) => void>();

  constructor(private readonly d: { publish: (topic: string, payload: string) => void; now: () => number; log: (m: string) => void }) {}

  onState(payload: string): void {
    const r = opsState.safeParse(safeJson(payload));
    if (r.success) this.state = r.data;
  }

  onResult(payload: string): void {
    const r = opsResult.safeParse(safeJson(payload));
    if (r.success) this.waiting.get(r.data.id)?.(r.data);
  }

  get ready(): boolean {
    return !!this.state?.online;
  }

  /**
   * Sends the order and waits for ops.sh's answer. `wait: false` for the brain itself and the broker: the answer cannot arrive
   * (the brain is gone, or the connection drops), so "sent" is all there is to say.
   */
  restart(service: OpsService, waitMs: number | false = 45_000): Promise<OpsResult | null> {
    const id = randomUUID();
    // ops.sh matches this exact JSON: keep the key order of the contract
    const order = opsOrder.parse({ v: PAYLOAD_VERSION, ts: new Date(this.d.now()).toISOString(), id, action: 'restart', service });
    this.d.log(`[ops] restart ${service} (${id})`);
    if (waitMs === false) {
      this.d.publish(SYSTEM_OPS, JSON.stringify(order));
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const done = (r: OpsResult | null) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(r);
      };
      const timer = setTimeout(() => done(null), waitMs);
      this.waiting.set(id, done);
      this.d.publish(SYSTEM_OPS, JSON.stringify(order));
    });
  }
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
