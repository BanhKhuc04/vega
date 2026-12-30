/**
 * The plant waterer and the fingerprint door lock (brief 0025): their tools, and what VEGA says about their events.
 * Watering runs at once (the device caps it); unlocking is held for the owner's confirmation, whatever risk the device
 * declares; enrolling a finger only arms the device, which waits for the button inside.
 */
import { FINGER_MAX } from '@vega/contract';
import type { Update } from '@vega/contract';
import { L } from './assistant';
import type { Lang } from './assistant';
import type { ToolResult } from './agent';
import type { Bus, SceneOut } from './bus';
import { cap, doors, label, plants } from './registry';
import type { Device, Registry } from './registry';
import { clip } from './text';
import { acNotice } from './ac';
import { WATER_DEFAULT_S } from './tools';
import type { ToolCall } from './tools';

export type EspCall = Extract<ToolCall, { name: 'plant_status' | 'water_plant' | 'door_status' | 'unlock_door' | 'finger' }>;
/** `data` of a result held until the owner confirms. */
export const PENDING = { pending: true } as const;

const hhmm = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
const fingerName = (id: number, names: Record<number, string>, lang: Lang) => names[id] ?? L(lang, `vân tay số ${id}`, `finger #${id}`);
/** A slot VEGAS never enrols: put there by another tool, it still opened the door on firmware from before v22. */
export const unknownFinger = (id: number) => id < 1 || id > FINGER_MAX;

function plantText(d: Device, lang: Lang): string {
  const parts = [
    d.soilPct !== undefined ? L(lang, `đất ẩm ${Math.round(d.soilPct)}%`, `soil ${Math.round(d.soilPct)}%`) : L(lang, 'chưa đọc được độ ẩm', 'no soil reading'),
    d.watering ? L(lang, 'đang tưới', 'watering now') : '',
    d.tankEmpty ? L(lang, 'bình nước cạn', 'water tank empty') : '',
    d.online ? '' : L(lang, 'mạch đang offline', 'device offline'),
  ];
  return `${cap(label(d, lang))}: ${parts.filter(Boolean).join(', ')}`;
}

function doorText(d: Device, names: Record<number, string>, lang: Lang): string {
  const u = d.lastUnlock;
  const how = !u ? '' : u.by === 'finger' && u.finger !== null ? fingerName(u.finger, names, lang) : u.by === 'button' ? L(lang, 'nút bên trong', 'the button inside') : L(lang, 'VEGAS', 'VEGAS');
  const parts = [
    d.locked === false ? L(lang, 'đang mở', 'unlocked') : L(lang, 'đang khóa', 'locked'),
    d.lockout ? L(lang, 'vân tay bị khóa tạm vì quét sai', 'fingerprints locked out after failed tries') : '',
    u ? L(lang, `mở lần cuối lúc ${hhmm(u.at)} (${how})`, `last opened at ${hhmm(u.at)} (${how})`) : '',
    d.online ? '' : L(lang, 'mạch đang offline', 'device offline'),
  ];
  return `${cap(label(d, lang))}: ${parts.filter(Boolean).join(', ')}`;
}

/** Runs a plant or door tool. A result with `data: PENDING` waits for the owner's "yes". */
export function espTool(c: EspCall, x: { reg: Registry; bus: Bus; fingers: Record<number, string>; lang: Lang; confirmed: boolean }): ToolResult {
  const { reg, bus, lang } = x;
  const offline = (d: Device): ToolResult => ({ ok: false, text: L(lang, `${cap(label(d, lang))} đang offline.`, `${label(d, lang)} is offline.`) });
  if (c.name === 'plant_status' || c.name === 'water_plant') {
    const all = plants(reg);
    if (!all.length) return { ok: false, text: L(lang, 'Chưa có mạch tưới cây nào.', 'There is no plant waterer yet.') };
    if (c.name === 'plant_status') return { ok: true, text: all.map((d) => plantText(d, lang)).join(' · ') };
    const d = c.args.device ? reg.get(c.args.device) : all.length === 1 ? all[0] : undefined;
    if (!d) return { ok: false, text: L(lang, `Tưới cây nào: ${all.map((x) => label(x, lang)).join(', ')}?`, `Which plant: ${all.map((x) => label(x, lang)).join(', ')}?`) };
    if (!d.online) return offline(d);
    if (d.tankEmpty) return { ok: false, text: L(lang, `${cap(label(d, lang))}: bình nước cạn, chưa tưới được.`, `${label(d, lang)}: the water tank is empty.`) };
    const s = c.args.seconds ?? WATER_DEFAULT_S;
    bus.send(d.room, d.id, { water_s: s });
    return { ok: true, text: L(lang, `Đang tưới ${label(d, lang)} ${s} giây.`, `Watering ${label(d, lang)} for ${s} s.`) };
  }
  const all = doors(reg);
  if (!all.length) return { ok: false, text: L(lang, 'Chưa có khóa cửa nào.', 'There is no door lock yet.') };
  if (c.name === 'door_status') return { ok: true, text: all.map((d) => doorText(d, x.fingers, lang)).join(' · ') };
  // shortcut: one door lock only; with a second one these commands need to name the door
  if (all.length > 1) return { ok: false, text: L(lang, 'Có nhiều khóa cửa: lệnh này chưa chọn được cửa nào.', 'There are several door locks: this command cannot pick one yet.') };
  const d = all[0]!;
  if (!d.online) return offline(d);
  if (c.name === 'unlock_door') {
    if (!x.confirmed) return { ok: true, text: `${label(d, lang)}: waiting for the owner to confirm on screen`, data: PENDING };
    bus.send(d.room, d.id, { unlock: true });
    return { ok: true, text: L(lang, `Đã mở ${label(d, lang)} trong 5 giây.`, `${label(d, lang)} unlocked for 5 s.`) };
  }
  const enroll = c.args.op === 'enroll';
  bus.send(d.room, d.id, enroll ? { enroll: c.args.id } : { delete: c.args.id });
  return {
    ok: true,
    text: enroll
      ? L(lang, `Bấm nút đăng ký trong hộp mạch cửa trong 30 giây, rồi đặt ngón tay hai lần (vân tay số ${c.args.id}).`, `Press the enrol button in the door's box within 30 s, then place the finger twice (finger #${c.args.id}).`)
      : L(lang, `Bấm nút đăng ký trong hộp mạch cửa trong 30 giây để xoá vân tay số ${c.args.id}.`, `Press the enrol button in the door's box within 30 s to delete finger #${c.args.id}.`),
  };
}

/**
 * What VEGA shows and says when a device reports an event; null = nothing (the exit button, a remote unlock the owner
 * just confirmed). Ids start with `door-` or `plant-`, so they reach the phone while the owner is away (phone.ts).
 * `guard` (M21: nobody home, no guests today): a lockout, or the door opened from inside, gets a `door-alarm-` id, an
 * urgent push with the camera's photo.
 */
export function eventNotice(u: Extract<Update, { type: 'deviceEvent' }>, reg: Registry, names: Record<number, string>, lang: Lang, guard = false): { scene: SceneOut; label: string; speech: string } | null {
  const d = reg.get(`${u.room}/${u.deviceId}`);
  const name = d ? cap(label(d, lang)) : u.deviceId;
  const id = `${u.room}-${u.deviceId}-${u.event}-${u.ts}`;
  const at = hhmm(u.ts);
  const ok = (title: string, ref: string, speech: string) => ({ scene: { scene: 'success' as const, ttl: 15, id: `door-${id}`, data: { title: clip(name, 60), ref: clip(ref, 60), checks: [clip(title, 80)] } }, label: clip(`${name}: ${title}`, 80), speech });
  const alert = (prefix: 'door' | 'door-alarm' | 'plant', title: string, error: string, level: 'normal' | 'medium' = 'medium') => ({ scene: { scene: 'alert' as const, ttl: 120, level: prefix === 'door-alarm' ? ('high' as const) : level, status: prefix === 'plant' ? L(lang, 'Tưới cây', 'Plant') : L(lang, 'Cửa nhà', 'Front door'), id: `${prefix}-${id}`, data: { title, ref: clip(name, 60), error: clip(error, 300) } }, label: clip(`${name}: ${title}`, 80), speech: error });
  switch (u.event) {
    case 'unlock': {
      if (guard && u.by === 'button')
        return alert('door-alarm', L(lang, 'mở từ bên trong', 'opened from inside'), L(lang, `${name}: cửa được mở từ bên trong lúc ${at}, khi không ai ở nhà. Kiểm tra xem ai vừa mở.`, `${name}: opened from inside at ${at} while nobody is home. Check who opened it.`));
      if (u.by !== 'finger' || u.finger === null) return null;
      if (unknownFinger(u.finger))
        return alert(guard ? 'door-alarm' : 'door', L(lang, 'vân tay lạ', 'unknown fingerprint'), L(lang, `${name}: một vân tay lạ (ô số ${u.finger}, VEGAS không đăng ký ô này) mở cửa lúc ${at}. Xoá ô này khỏi cảm biến và nạp lại firmware cửa.`, `${name}: an unknown fingerprint (slot ${u.finger}, which VEGAS never enrols) opened the door at ${at}. Delete it from the sensor and reflash the door firmware.`));
      const who = fingerName(u.finger, names, lang);
      return ok(who, L(lang, `vân tay · ${at}`, `fingerprint · ${at}`), L(lang, `${name}: ${who} mở cửa lúc ${at}.`, `${name}: ${who} opened the door at ${at}.`));
    }
    case 'lockout':
      return alert(guard ? 'door-alarm' : 'door', L(lang, 'quét sai vân tay nhiều lần', 'fingerprint lockout'), L(lang, `${name}: ${u.tries ?? 'nhiều'} lần quét vân tay sai liền lúc ${at}. Vân tay bị khóa tạm 60 giây.${guard ? ' Không ai ở nhà, kiểm tra xem ai đang ở cửa.' : ''}`, `${name}: ${u.tries ?? 'several'} failed fingerprint tries in a row at ${at}. Fingerprints are locked out for 60 s.${guard ? ' Nobody is home: check who is at the door.' : ''}`));
    case 'enrolled':
      return ok(L(lang, `đã thêm vân tay số ${u.finger}`, `finger #${u.finger} enrolled`), at, L(lang, `Đã thêm vân tay số ${u.finger}.`, `Finger #${u.finger} enrolled.`));
    case 'deleted':
      return ok(L(lang, `đã xoá vân tay số ${u.finger}`, `finger #${u.finger} deleted`), at, L(lang, `Đã xoá vân tay số ${u.finger}.`, `Finger #${u.finger} deleted.`));
    case 'enroll_failed':
      return alert('door', L(lang, 'chưa thêm được vân tay', 'enrolment failed'), L(lang, `Chưa thêm được vân tay số ${u.finger}: thử lại, đặt ngón tay giống nhau cả hai lần.`, `Finger #${u.finger} was not enrolled: try again with the same finger both times.`), 'normal');
    case 'learned':
    case 'learn_failed':
      return acNotice(u, reg, lang);
    case 'tank_empty':
      return alert('plant', L(lang, 'bình nước cạn', 'water tank empty'), L(lang, `${name}: bình nước tưới cây đã cạn, đổ thêm nước nhé.`, `${name}: the water tank is empty, please refill it.`));
  }
}
