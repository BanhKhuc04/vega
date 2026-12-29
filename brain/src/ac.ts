/**
 * The infrared air conditioner (brief 0032): its tools, and what VEGA says when the board learns the remote.
 * IR is one-way: the state the board reports is the last command, so VEGA says "đã gửi lệnh", never "điều hoà đang chạy".
 * Low risk (the owner chose no Confirm), but `set_ac` is PHYSICAL: outside content never reaches it.
 */
import { AC_MAX_C, AC_MIN_C } from '@vega/contract';
import type { AcMode, FanSpeed, Update } from '@vega/contract';
import { L } from './assistant';
import type { Lang } from './assistant';
import type { ToolResult } from './agent';
import type { AcCmd, Bus, SceneOut } from './bus';
import { acs, cap, label } from './registry';
import { clip } from './text';
import type { Device, Registry } from './registry';
import type { ToolCall } from './tools';

export type AcCall = Extract<ToolCall, { name: 'set_ac' | 'ac_status' | 'ir_learn' }>;
/** What the sleep scene sets (the owner's choice, brief 0032 IR9): cool at 26 °C, switched on if it was off. */
export const SLEEP_AC = { power: true, mode: 'cool', target_c: 26 } as const;

const MODE: Record<AcMode, [string, string]> = { cool: ['lạnh', 'cool'], heat: ['sưởi', 'heat'], dry: ['khô', 'dry'], fan: ['quạt', 'fan only'], auto: ['tự động', 'auto'] };
const FAN: Record<FanSpeed, [string, string]> = { auto: ['quạt tự động', 'fan auto'], low: ['quạt nhẹ', 'fan low'], medium: ['quạt vừa', 'fan medium'], high: ['quạt mạnh', 'fan high'] };

/** "bật, lạnh 26 độ, quạt tự động" */
export function acText(s: { power?: boolean; mode?: AcMode; targetC?: number; fanSpeed?: FanSpeed }, lang: Lang): string {
  if (s.power === false) return L(lang, 'tắt', 'off');
  const m = s.mode ? L(lang, ...MODE[s.mode]) : '';
  return [L(lang, 'bật', 'on'), [m, s.targetC !== undefined ? L(lang, `${s.targetC} độ`, `${s.targetC} °C`) : ''].filter(Boolean).join(' '), s.fanSpeed ? L(lang, ...FAN[s.fanSpeed]) : ''].filter(Boolean).join(', ');
}

/** Sends `cmd` to `d` and says what was sent, merged with the last state. */
export function sendAc(d: Device, cmd: Exclude<AcCmd, { learn: 'protocol' }>, bus: Bus, lang: Lang): ToolResult {
  if (!d.online) return { ok: false, text: L(lang, `Mạch ${label(d, lang)} đang mất kết nối.`, `The ${label(d, lang)} board is offline.`) };
  if (!d.acProtocol) return { ok: false, text: L(lang, `Chưa học remote ${label(d, lang)}: nói "học remote điều hoà".`, `The ${label(d, lang)} remote is not learned yet: say "learn the AC remote".`) };
  bus.send(d.room, d.id, cmd);
  const next = { power: cmd.power ?? d.power, mode: cmd.mode ?? d.mode, targetC: cmd.target_c ?? d.targetC, fanSpeed: cmd.fan_speed ?? d.fanSpeed };
  return { ok: true, text: L(lang, `Đã gửi lệnh: ${label(d, lang)} ${acText(next, lang)}.`, `Sent: ${label(d, lang)} ${acText(next, lang)}.`) };
}

export function acTool(c: AcCall, x: { reg: Registry; bus: Bus; lang: Lang }): ToolResult {
  const { reg, bus, lang } = x;
  const all = acs(reg);
  if (!all.length) return { ok: false, text: L(lang, 'Chưa có điều hoà nào.', 'There is no air conditioner yet.') };
  if (c.name === 'ac_status') {
    const line = (d: Device) => `${cap(label(d, lang))} (${L(lang, 'lệnh cuối', 'last command')}): ${acText(d, lang)}${d.online ? '' : L(lang, ', mạch đang offline', ', board offline')}${d.acProtocol ? '' : L(lang, ', chưa học remote', ', remote not learned')}`;
    return { ok: true, text: all.map(line).join(' · ') };
  }
  const d = c.args.device ? reg.get(c.args.device) : all.length === 1 ? all[0] : undefined;
  if (!d || !all.includes(d)) return { ok: false, text: L(lang, `Điều hoà nào: ${all.map((x) => label(x, lang)).join(', ')}?`, `Which air conditioner: ${all.map((x) => label(x, lang)).join(', ')}?`) };
  if (c.name === 'ir_learn') {
    if (!d.online) return { ok: false, text: L(lang, `Mạch ${label(d, lang)} đang mất kết nối.`, `The ${label(d, lang)} board is offline.`) };
    bus.send(d.room, d.id, { learn: 'protocol' });
    return { ok: true, text: L(lang, 'Chĩa remote điều hoà vào mạch và bấm một nút trong 15 giây.', 'Point the AC remote at the board and press any button within 15 seconds.') };
  }
  const { power, mode, fan_speed, delta } = c.args;
  // "tăng 1 độ": from the last setpoint; the board keeps it in 16-30 too
  const target_c = delta !== undefined ? Math.min(AC_MAX_C, Math.max(AC_MIN_C, (d.targetC ?? SLEEP_AC.target_c) + delta)) : c.args.target_c;
  return sendAc(d, { ...(power !== undefined && { power }), ...(mode && { mode }), ...(target_c !== undefined && { target_c }), ...(fan_speed && { fan_speed }) }, bus, lang);
}

/** What VEGA shows and says when the board learned the remote, or could not. Ids start with `ac-`: not pushed to the phone. */
export function acNotice(u: Extract<Update, { type: 'deviceEvent' }>, reg: Registry, lang: Lang): { scene: SceneOut; label: string; speech: string } {
  const d = reg.get(`${u.room}/${u.deviceId}`);
  const name = d ? label(d, lang) : u.deviceId;
  const id = `ac-${u.room}-${u.deviceId}-${u.event}-${u.ts}`;
  if (u.event === 'learned') {
    const speech = L(lang, `Đã nhận remote điều hoà (${u.protocol ?? '?'}). Giờ nói "bật điều hoà 26 độ" được rồi.`, `Got the AC remote (${u.protocol ?? '?'}). You can now say "set the AC to 26".`);
    return { scene: { scene: 'success', ttl: 15, id, data: { title: clip(name, 60), ref: u.protocol ?? '', checks: [L(lang, 'đã học remote', 'remote learned')] } }, label: clip(`${name}: ${u.protocol ?? ''}`, 80), speech };
  }
  const why = {
    timeout: L(lang, 'không thấy remote trong 15 giây', 'no remote within 15 seconds'),
    noise: L(lang, 'tín hiệu không rõ: lại gần mạch hơn và bấm lại', 'the signal was garbled: come closer and try again'),
    unknown: L(lang, 'remote này không phải loại Daikin VEGAS điều khiển được', 'this remote is not a Daikin VEGAS can drive'),
  }[u.reason ?? 'noise'];
  const speech = L(lang, `Chưa học được remote điều hoà: ${why}.`, `Could not learn the AC remote: ${why}.`);
  return { scene: { scene: 'alert', ttl: 60, level: 'normal', id, status: L(lang, 'Điều hoà', 'Air conditioner'), data: { title: L(lang, 'chưa học được remote', 'remote not learned'), ref: clip(name, 60), error: clip(speech, 300) } }, label: clip(`${name}: ${u.reason ?? 'failed'}`, 80), speech };
}
