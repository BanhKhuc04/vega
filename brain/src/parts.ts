/**
 * Every part of VEGAS in one list, for the screens (`parts` in `GET /api/system`): on the Pi and on the PC, up or not, which
 * version, since when, and one sentence when something is wrong. It only reads what others report; the two things nobody
 * reports, the PC's Ollama and the gate in front of it, are asked once a minute while the PC is on (this loads no model).
 * `up: null` is "not known", never "fine": it always comes with a reason. No host name, address, path or token goes in.
 */
import { connect } from 'node:net';
import type { CoreStateMsg } from '@vega/contract';
import { L } from './assistant';
import { isHomeUrl } from './cloud-gate';
import type { Config, Provider } from './config';
import type { HealthWatch } from './health';

const MIN = 60_000;
/** health.sh reports every minute: older than this, its word no longer counts (as HealthWatch's own limit). */
const STALE_MS = 5 * MIN;
const PROBE_EVERY_MS = MIN;
const PROBE_TIMEOUT_MS = 3000;

export interface Part {
  id: 'brain' | 'voice' | 'vision' | 'mqtt' | 'ui' | 'pc-agent' | 'mic' | 'gate' | 'ollama' | 'backup' | 'health' | 'same-version';
  where: 'pi' | 'pc' | 'both';
  /** null = not known (`problem` says why). */
  up: boolean | null;
  /** The commit (7 characters) or a version number. */
  version: string | null;
  /** When this state began, ms; null when not known. */
  since: number | null;
  /** When it was last measured, ms; null = never. */
  seen: number | null;
  problem: string | null;
  /** Not up, and no fault: the PC's AI is closed while the owner plays. */
  off?: true;
  /** Only on `ollama`: its models, and whether each is in memory now. */
  models?: { name: string; loaded: boolean }[];
}

/** What a probe of the PC's AI found. `ollama` null: the gate answered but did not let the question through. */
export interface AiProbe {
  gate: boolean;
  ollama: boolean | null;
  version: string | null;
  models: { name: string; loaded: boolean }[];
}

export interface PartsDeps {
  config: Config;
  health: Pick<HealthWatch, 'snapshot'> | null;
  /** What pc-agent last said about itself (its Last Will says offline), or null. */
  pc(): { online: boolean; agent?: string; game?: boolean; ollamaUpdating?: boolean; at: number | null } | null;
  /** Ollama answers again after it did not. */
  aiBack?(): void;
  /** Whether the brain is connected to MQTT. */
  mqtt(): boolean;
  probe?: (baseUrl: string, apiKey?: string) => Promise<AiProbe>;
  now(): number;
}

/** One measured state: `since` is null until a change was seen (after a restart nobody knows how long it has been so). */
interface Seen<T> {
  value: T;
  since: number | null;
  seen: number;
}
const note = <T>(was: Seen<T> | null, value: T, now: number): Seen<T> => ({ value, since: !was ? null : was.value === value ? was.since : now, seen: now });

export class Parts {
  private readonly startedAt: number;
  private micSeen: Seen<CoreStateMsg['mic'] | null> | null = null;
  private gate: Seen<boolean> | null = null;
  private ollama: Seen<boolean | null> | null = null;
  private ai: AiProbe | null = null;
  private probedAt = -Infinity;

  constructor(private readonly d: PartsDeps) {
    this.startedAt = d.now();
  }

  /** `mic` of `vega/desk/core/state`. A retained one is from an unknown time. */
  onMic(mic: CoreStateMsg['mic'] | null, retained: boolean): void {
    this.micSeen = note(retained ? null : this.micSeen, mic, this.d.now());
  }

  /** The AI on the owner's PC; never a cloud somebody named in LLM_LOCAL. */
  private provider(): Provider | undefined {
    const p = this.d.config.localAi ? this.d.config.providers[this.d.config.localAi] : undefined;
    return p && isHomeUrl(p.baseUrl) ? p : undefined;
  }

  /** Every 30 s (service.ts): asks the gate and Ollama at most once a minute, not at all while the PC is off. */
  async tick(): Promise<void> {
    const p = this.provider();
    if (!p || !this.d.pc()?.online) {
      this.ai = this.gate = this.ollama = null; // asked afresh when it is back
      this.probedAt = -Infinity;
      return;
    }
    const now = this.d.now();
    if (now - this.probedAt < PROBE_EVERY_MS) return;
    this.probedAt = now;
    const ai = await (this.d.probe ?? probeAi)(p.baseUrl, p.apiKey);
    if (!this.d.pc()?.online) return; // it went off meanwhile
    this.ai = ai;
    this.gate = note(this.gate, ai.gate, this.d.now());
    const was = this.ollama?.value;
    this.ollama = note(this.ollama, ai.gate ? ai.ollama : null, this.d.now());
    if (was === false && ai.ollama) this.d.aiBack?.();
  }

  list(): Part[] {
    const now = this.d.now();
    const t = (vi: string, en: string) => L(this.d.config.lang, vi, en);
    const h = this.d.health?.snapshot() ?? null;
    const fresh = h?.reportedAt != null && now - h.reportedAt <= STALE_MS;
    const silent = t('Bộ báo cáo trên Pi đang im nên em chưa biết.', 'The health report on the Pi is silent, so I do not know.');

    const container = (id: Part['id'], service: string, vi: string, en: string): Part => {
      const base = { id, where: 'pi' as const, version: null, since: null, seen: h?.reportedAt ?? null };
      if (!fresh) return { ...base, up: null, problem: silent };
      const s = h.services?.find((x) => x.name === service);
      if (!s) return { ...base, up: false, problem: t(`${vi} chưa được cài hoặc đã bị xoá.`, `${en} is not installed or was removed.`) };
      const at = { ...base, version: s.version ?? null };
      if (s.state === 'running' && s.health === 'starting') return { ...at, up: null, problem: t(`${vi} đang khởi động.`, `${en} is starting.`) };
      if (s.state === 'running' && s.health !== 'unhealthy') return { ...at, up: true, since: s.started ? Date.parse(s.started) : null, problem: null };
      return { ...at, up: false, problem: s.state === 'running' ? t(`${vi} đang chạy nhưng không trả lời.`, `${en} runs but does not answer.`) : t(`${vi} không chạy.`, `${en} is not running.`) };
    };

    const commit = this.d.config.commit?.slice(0, 7) ?? null;
    const brain: Part = { id: 'brain', where: 'pi', up: true, version: commit, since: this.startedAt, seen: now, problem: null };
    let mqtt = container('mqtt', 'mosquitto', 'Kênh tin MQTT', 'MQTT');
    const live = this.d.mqtt();
    if (!live) mqtt = { ...mqtt, up: false, since: null, seen: now, problem: t('Bộ não mất kết nối với kênh tin MQTT.', 'The brain lost its MQTT connection.') };

    // the PC: only while MQTT is up does pc-agent's word (and its Last Will) count
    const pc = this.d.pc();
    const online = live && pc?.online === true;
    const agent = /\+([0-9a-f]{7})$/.exec(pc?.agent ?? '')?.[1] ?? null;
    const why = !live
      ? t('Em mất kết nối MQTT nên chưa biết máy tính ra sao.', 'I lost MQTT, so I do not know about the PC.')
      : !pc
        ? t('Máy tính chưa báo gì cho em.', 'The PC has not reported yet.')
        : t('Máy tính đang tắt hoặc pc-agent không chạy nên em chưa biết.', 'The PC is off or pc-agent is not running, so I do not know.');
    const pcAgent: Part = {
      id: 'pc-agent',
      where: 'pc',
      up: live && pc ? pc.online : null,
      version: agent ?? pc?.agent ?? null,
      since: live ? (pc?.at ?? null) : null,
      seen: live && pc ? now : null, // the broker tells at once
      problem: online ? null : live && pc ? t('Máy tính đang tắt hoặc pc-agent không chạy.', 'The PC is off or pc-agent is not running.') : why,
    };
    const unknownPc = (id: Part['id'], seen: number | null, problem = why): Part => ({ id, where: 'pc', up: null, version: null, since: null, seen, problem });

    const m = this.micSeen;
    const mic: Part =
      !online || !m?.value
        ? unknownPc('mic', m?.seen ?? null, online ? t('pc-agent chưa báo trạng thái mic.', 'pc-agent has not said how the microphone is.') : why)
        : { id: 'mic', where: 'pc', up: m.value === 'on', version: null, since: m.since === null ? null : Math.max(m.since, pc.at ?? 0), seen: m.seen, problem: m.value === 'on' ? null : m.value === 'off' ? t('Sếp đang tắt mic.', 'You turned the microphone off.') : t('Không thấy mic: có thể đã bị rút ra.', 'No microphone found: it may be unplugged.') };

    const ai = online ? this.ai : null;
    const model = this.provider()?.model;
    const notYet = !online ? why : !model ? t('AI trên máy tính chưa được bật.', 'The AI on the PC is not turned on.') : t('Em đang kiểm tra.', 'I am checking.');
    const gate: Part = !ai ? unknownPc('gate', null, notYet) : { id: 'gate', where: 'pc', up: ai.gate, version: null, since: this.gate!.since, seen: this.gate!.seen, problem: ai.gate ? null : t('Cổng gác AI trên máy tính không trả lời.', 'The AI gate on the PC does not answer.') };
    let ollama = unknownPc('ollama', null, notYet);
    if (ai && this.ollama) {
      const missing = ai.ollama === true && model !== undefined && !ai.models.some((x) => x.name === model || x.name === `${model}:latest`);
      ollama = {
        id: 'ollama',
        where: 'pc',
        up: ai.gate ? ai.ollama : null,
        version: ai.version,
        since: ai.gate && ai.ollama !== null ? this.ollama.since : null,
        seen: ai.gate ? this.ollama.seen : null,
        problem: !ai.gate
          ? t('Cổng gác không trả lời nên em chưa biết AI riêng ra sao.', 'The gate does not answer, so I do not know about Ollama.')
          : ai.ollama === null
            ? t('Cổng gác không cho em hỏi AI riêng: mật khẩu hai bên có thể đã lệch.', 'The gate refused my question to Ollama: the two sides may have different tokens.')
            : !ai.ollama
              ? t('AI riêng trên máy tính không chạy.', 'Ollama is not running on the PC.')
              : missing
                ? t('AI riêng đang chạy nhưng thiếu model em dùng.', 'Ollama runs but the model I use is missing.')
                : null,
        ...(ai.ollama && { models: ai.models }),
      };
    }

    // its own installer runs: not off, and not to be opened a second time
    if (online && pc.ollamaUpdating) ollama = { ...ollama, up: null, since: null, problem: t('AI riêng đang tự cập nhật, chờ vài phút.', 'Your own AI is updating itself: a few minutes.') };
    else if (online && pc.game && ollama.up === false) ollama.off = true; // a warning again once the game is over

    const b = h?.backup ?? null;
    const bad = h?.problems.find((p) => p.key === 'backup');
    const backup: Part = {
      id: 'backup',
      where: 'pi',
      up: bad ? false : b ? true : null,
      version: null,
      since: b ? Date.parse(b.ts) : null,
      seen: b ? Date.parse(b.ts) : null,
      problem: bad
        ? !b
          ? t('Chưa có bản sao lưu nào.', 'There is no backup yet.')
          : b.ok
            ? t('Bản sao lưu gần nhất đã quá cũ.', 'The last backup is too old.')
            : t('Lần sao lưu gần nhất bị lỗi.', 'The last backup failed.')
        : !b
          ? t('Em chưa nhận được báo cáo sao lưu.', 'I have not had a backup report yet.')
          : b.error || !b.offsite
            ? t('Bản sao lưu chỉ nằm trên Pi, chưa có bản nào ở ngoài.', 'The backup is only on the Pi, with no copy elsewhere.')
            : null,
    };
    const waiting = h?.reportedAt == null && now - this.startedAt <= STALE_MS;
    const report: Part = {
      id: 'health',
      where: 'pi',
      up: !h || waiting ? null : fresh,
      version: null,
      since: null,
      seen: h?.reportedAt ?? null,
      problem: !h ? t('Theo dõi sức khoẻ của Pi đang tắt.', 'Watching the Pi is turned off.') : waiting ? t('Em đang chờ báo cáo đầu tiên từ Pi.', 'I am waiting for the first report from the Pi.') : fresh ? null : t('Bộ báo cáo trên Pi đã im hơn 5 phút.', 'The health report on the Pi has been silent for over 5 minutes.'),
    };
    const both = online && commit !== null && agent !== null;
    const same: Part = {
      id: 'same-version',
      where: 'both',
      up: both ? commit === agent : null,
      version: commit,
      since: null,
      seen: both ? now : null,
      problem: !online ? why : !both ? t('Có bên chưa báo phiên bản nên em chưa so được.', 'One side has not said its version, so I cannot compare.') : commit === agent ? null : t(`Hai máy đang chạy hai bản khác nhau: Pi ${commit}, máy tính ${agent}.`, `The two run different versions: Pi ${commit}, PC ${agent}.`),
    };
    return [
      brain,
      container('voice', 'vega-voice', 'Giọng nói trên Pi', 'The voice on the Pi'),
      container('vision', 'vega-vision', 'Phần nhìn trên Pi', 'Vision on the Pi'),
      mqtt,
      container('ui', 'vega-ui', 'Trang web của VEGAS', "VEGAS's web page"),
      pcAgent,
      mic,
      gate,
      ollama,
      backup,
      report,
      same,
    ];
  }
}

/**
 * Is the gate there (a TCP connection), and does Ollama answer behind it? Two questions, because a gate whose Ollama is off
 * only closes the connection. The same three GET routes the gate already lets through (infra/pc/ollama_gate.py).
 */
export async function probeAi(baseUrl: string, apiKey?: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<AiProbe> {
  const u = new URL(baseUrl);
  const none = { ollama: null, version: null, models: [] };
  const gate = await new Promise<boolean>((resolve) => {
    const s = connect({ host: u.hostname, port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80), timeout: timeoutMs });
    const end = (ok: boolean) => (s.destroy(), resolve(ok));
    s.once('connect', () => end(true)).once('timeout', () => end(false)).once('error', () => end(false));
  });
  if (!gate) return { gate, ...none };
  const get = async (path: string): Promise<unknown> => {
    const r = await fetch(`${u.origin}${path}`, { ...(apiKey && { headers: { authorization: `Bearer ${apiKey}` } }), signal: AbortSignal.timeout(timeoutMs) });
    if (r.ok) return r.json();
    await r.body?.cancel();
    return r.status;
  };
  try {
    const version = await get('/api/version');
    if (typeof version === 'number') return { gate, ...none };
    const [tags, ps] = await Promise.all([get('/api/tags'), get('/api/ps')]);
    const loaded = new Set(names(ps));
    const v = (version as { version?: unknown } | null)?.version;
    return { gate, ollama: true, version: typeof v === 'string' ? v.slice(0, 20) : null, models: names(tags).map((name) => ({ name, loaded: loaded.has(name) })) };
  } catch {
    return { gate, ...none, ollama: false };
  }
}

/** The model names of an Ollama `/api/tags` or `/api/ps` answer. */
function names(x: unknown): string[] {
  const list = (x as { models?: unknown } | null)?.models;
  return Array.isArray(list) ? list.map((m) => (m as { name?: unknown } | null)?.name).filter((n): n is string => typeof n === 'string' && n.length > 0 && n.length <= 80).slice(0, 30) : [];
}
