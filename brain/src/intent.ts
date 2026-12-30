import { asksFor, fold, stripWake } from './text';
import { FILLERS, FILLER_PHRASES, IT, QUESTION, SCENES, SPLIT, acting, asks, asksBack, dropOpener, negated, withPlurals } from './local';
import type { LocalOptions } from './local';
import type { Metric, Registry } from './registry';
import type { SceneName, ToolCall } from './tools';

/**
 * Second local tier (M11, brief 0018), between the exact router (local.ts) and the LLM: understands a command said
 * differently ("cho đèn sáng lên", "tắt ổ cắm trong bếp giúp, sợ cháy") or misheard by STT ("phòng mỹ độ") by its
 * closest example sentence (character trigrams, TF-IDF, cosine), then takes the device and room from the same name
 * tables as the exact router. No model file, no network, well under a millisecond.
 *
 * It is stricter than it looks: a device is switched only with an on/off verb that agrees with the meaning, a device
 * named unambiguously, and no negation, time, condition or question word in that clause; anything it is unsure of goes
 * to the LLM. Reading sensors and listing devices only need the meaning to be clear.
 */

type Intent = 'on' | 'off' | Metric | SceneName | 'list' | 'none';

// Written for this tier, not copied from brain/bench/cases.jsonl: the bench measures how well it generalises.
const EXAMPLES: Record<Intent, string[]> = {
  on: [
    'bật đèn', 'mở đèn', 'bật đèn lên đi', 'bật giúp cái đèn', 'cho đèn sáng', 'làm đèn sáng lên', 'mở giùm đèn',
    'bật dùm cái đèn với', 'thắp đèn lên', 'bật ổ cắm', 'mở ổ cắm', 'cấp điện ổ cắm', 'bật hết đèn', 'bật tất cả',
    'mở đèn ra', 'turn on the light', 'switch the lamp on', 'lights on', 'put the light on', 'power on the plug',
    'turn the socket on',
  ],
  off: [
    'tắt đèn', 'tắt đèn đi', 'tắt giùm cái đèn', 'tắt bớt đèn', 'tắt hết đèn đi', 'tắt ổ cắm', 'ngắt ổ cắm',
    'ngắt điện ổ cắm', 'tắt tất cả', 'tắt hết mọi thứ', 'tắt dùm cái ổ cắm', 'turn off the light', 'switch the lamp off',
    'lights off', 'kill the lights', 'power off the plug', 'turn everything off', 'cut the power to the socket',
  ],
  temp: [
    'nhiệt độ bao nhiêu', 'mấy độ rồi', 'phòng nóng không', 'trời có lạnh không', 'trời có mát không',
    'nhiệt độ trong phòng', 'nhiệt độ ngoài trời', 'bây giờ bao nhiêu độ', 'nóng không', 'ngoài kia lạnh không',
    'nhiệt độ ban công', 'oi bức không', 'what is the temperature', 'how hot is it', 'is it cold outside',
    'temperature in the bedroom', 'how warm is the room',
  ],
  humidity: [
    'độ ẩm bao nhiêu', 'phòng ẩm không', 'ẩm thấp không', 'độ ẩm trong phòng', 'độ ẩm ngoài trời',
    'trời có hanh khô không', 'không khí khô không', 'độ ẩm hiện tại', 'how humid is it', 'humidity level',
    'is the air dry',
  ],
  co2: [
    'co2 bao nhiêu', 'nồng độ co2', 'chất lượng không khí', 'không khí có sạch không', 'phòng có bí không',
    'có ngột ngạt không', 'phòng bí bách quá', 'không khí có tốt không', 'chỉ số co2', 'air quality', 'co2 level',
    'is the air stuffy', 'how fresh is the air',
  ],
  sleep: [
    'đi ngủ', 'ngủ thôi', 'tôi đi ngủ đây', 'chuẩn bị đi ngủ', 'chế độ ngủ', 'chúc ngủ ngon', 'ngủ ngon nhé',
    'good night', 'time for bed', 'i am going to bed', 'sleep mode on',
  ],
  focus: [
    'vào chế độ tập trung', 'tập trung làm việc', 'mình cần tập trung', 'bắt đầu làm việc', 'bắt đầu học', 'học bài',
    'làm việc sâu', 'pomodoro', 'mở pomodoro', 'focus mode', 'start focusing', 'deep work time', 'i need to study',
    'let me concentrate',
  ],
  list: [
    'có những thiết bị gì', 'danh sách thiết bị', 'kể tên thiết bị', 'nhà có gì điều khiển được', 'thiết bị nào đang mở',
    'những gì đang bật', 'cái gì đang chạy', 'các thiết bị trong nhà', 'list devices', 'what devices do i have',
    'what is switched on', 'show all devices',
  ],
  none: [
    'kể chuyện cười', 'kể một câu chuyện', 'thủ đô nước nhật là gì', 'ai là tổng thống mỹ', 'cảm ơn nhé', 'cảm ơn bạn',
    'bạn tên gì', 'bạn khỏe không', 'ngày mấy tháng mấy', 'hôm nay thứ mấy', 'viết một đoạn văn', 'làm thơ về mùa thu',
    'dịch câu này sang tiếng anh', 'hát một bài đi', 'mở nhạc', 'bật nhạc lên', 'mở youtube', 'gửi tin nhắn cho mẹ',
    'gọi điện cho bố', 'buồn ngủ', 'mệt mỏi', 'trời có nắng không', 'thời tiết có đẹp không', 'có bão không', // the sky, not a sensor
    'tell me a joke', 'what is the capital of japan', 'thank you',
    'who are you', 'write an email', 'play some music',
    // write actions (M14) are the LLM's: "chạy" is not "cái gì đang chạy", the PC sleeping is not the home's sleep scene
    'chạy lại build', 'chạy lại build hỏng', 'chạy lại ci', 'rerun the build', 'cho máy tính ngủ', 'máy tính đi ngủ', 'put the pc to sleep',
  ],
};

/** Below this the meaning is unclear: the piece is context at best. */
const MIN_SCORE = 0.45;
/** A sensor is read only when the sentence has a word about it. */
const ABOUT: Record<Metric, RegExp> = {
  temp: / (?:(?:may|my|bao nhieu|nhiet) do|do bao nhieu|nhiet|nong|lanh|mat|am|buc|ret|temp|temperature|degrees?|hot|heat|cold|warm|cool|chilly) /,
  humidity: / (?:am|kho|hanh|nom|humid|humidity|dry|damp) /,
  co2: / (?:co2|khong khi|bi (?:qua|the|lam)|bach|ngot|ngat|tho|thoang|air|stuffy|fresh) /,
};
/** A device switch or a scene needs a clearer match than a read. */
const ACT_SCORE = 0.55;
/** A piece this close to small talk or another request sends the whole command to the LLM. */
const NONE_SCORE = 0.5;
/** A read beside a switch in the same command: it must be this clear, or it is just a remark. */
const CONTEXT_READ_SCORE = 0.8;

const ON = ['turn on', 'switch on', 'sang len', 'bat', 'mo', 'on']; // "cho đèn sáng lên"; "sáng quá" is only a remark
const OFF = ['turn off', 'switch off', 'tat', 'ngat', 'off'];
const ALL = ['tat ca', 'moi thu', 'everything', 'het', 'all'];
/** Leaving a scene ("tắt chế độ ngủ", "huỷ chế độ tập trung"): never start it here. */
const STOP = ['ket thuc', 'tat', 'huy', 'thoat', 'bo', 'ngung', 'stop', 'cancel', 'end', 'exit', 'off', 'turn off', 'quit', 'pause', 'disable', 'deactivate', 'leave', 'finish', 'done'];
/**
 * A scene runs only when its own word is said (finding 59): the classifier alone puts "chế độ khô", "tôi đi làm đây" and
 * "game mode" next to "chế độ ngủ" / "focus mode". "học", "làm việc" and "study" alone are too wide ("đi học", "làm việc
 * nhà", "study abroad"): those go to the LLM.
 */
const SCENE_WORDS: Record<'sleep' | 'focus', string[]> = {
  sleep: ['ngu', 'sleep', 'bed', 'good night'],
  focus: ['tap trung', 'focus', 'focusing', 'pomodoro', 'deep work', 'hoc bai', 'lam viec sau', 'concentrate'],
};
/** Says no, asks, or tells what happened: "anh không ngủ được", "phim này hay không", "hôm qua anh đi ngủ muộn", "ngủ chưa". */
const NO_ORDER = / (?:khong|ko|dung|dau co|chua|chang|cha|khoi|thoi khong|vua|da|roi|xong|mat|kho|dao nay|thuc day|hom qua|hom kia|hom truoc|hom no|toi qua|dem qua|sang nay|hoi nay|luc nay|lan truoc|ai|gi|sao|nao|may gio|bao gio|bao nhieu|bao lau|nen|dont|don t|do not|not|never|no|cant|can t|cannot|didn t|was|were|did|slept|went|last night|yesterday|should|how|why|who|what|when|where) /;
/** Around a scene's own words in an order: "em bật giúp anh chế độ xem phim nhé", "anh đi ngủ đây". "bạn", "bận" are not "kịch bản". */
const SCENE_VERB = / (?:(?:vao |chay |chuyen (?:sang )?|mo |switch to |start |run )?(?:che do|canh|kich ban|mode|scene)|bat dau|bat|kich hoat|khoi dong|turn on|switch on|activate|enable)(?= )/g;
const SCENE_FILLER = new Set('vao chay chuyen sang mo start cho giup cai ho voi nhe nha di thoi luon ngay bay gio day a u uh ok em anh chi toi minh sep vegas vega oi hey on to go the my me please now i m am going help can let it s'.split(' '));
/** Only Focus takes a length; "9 giờ đi ngủ" and "5 phút nữa" are later, "ngủ 5 tiếng" is told. */
const LENGTH = / (?:trong )?\d+ (?:phut|tieng|minutes?|mins?|hours?)(?= )/g;

/**
 * May a scene that was guessed (by an AI, or by the closest example above) run at once? `order`: the whole sentence is the order.
 * `no`: it denies, asks or tells. `ask`: anything else, for the owner's Confirm. A scene's word alone is no order: "ngủ" is in
 * "anh không ngủ được" and "mẹ anh đi ngủ" too. `written`: the sentence with its accents, when `text` has lost them.
 */
export function sceneOrder(text: string, name: string, phrases: readonly string[], written = text): 'order' | 'ask' | 'no' {
  const own = SCENE_WORDS[name as SceneName];
  const f = ` ${fold(dropOpener(stripWake(text)))} `;
  // "ngu" (stupid) folds like "ngủ"; "on the bed" is no order
  const mine = (own ?? []).filter((w) => w !== 'ngu' || /ngủ/i.test(written.normalize('NFC'))).flatMap((w) => (w === 'bed' ? ['to bed', 'for bed'] : [w]));
  const said = [...phrases.map((p) => fold(p)), ...mine].sort((a, b) => b.length - a.length).find((p) => f.includes(` ${p} `));
  const at = said ? f.indexOf(` ${said} `) : f.length;
  const before = f.slice(0, at).trim();
  const rest = `${before} ${said ? f.slice(at + said.length + 1).trim() : ''}`.trim(); // without the scene's own words: "ra khỏi nhà" folds to a "khỏi" (no need)
  if (text.includes('?') || /(?<!\p{L})dậy(?!\p{L})/iu.test(text.normalize('NFC')) || NO_ORDER.test(` ${rest} `) || QUESTION.test(f) || asks(rest, text) || asksBack(text) || asksFor(text) || negated(rest)) return 'no';
  if (!said) return 'ask';
  if (STOP.some((w) => new RegExp(`(?:^| )${w}(?: (?:che do|canh|cai|the|mode))*$`).test(before))) return 'no'; // "tắt chế độ ngủ"
  // "anh đi xem phim" is going to the cinema: the owner's own scenes need "bật" or "chế độ" too
  const bare = ` ${rest} `.replace(own && name === 'focus' ? LENGTH : /$^/, '').replace(/ (?:lam on|chuan bi|need to|time(?: for| to)?)(?= )/g, '');
  const left = bare.replace(SCENE_VERB, '').trim();
  const told = /(?<!\p{L})(?:mẹ|họ|dạy|nhà)(?!\p{L})/iu.exec(written.normalize('NFC'))?.[0]; // they fold like "me", "hộ", "đây", "nha"
  return (!left || left.split(/\s+/).every((w) => SCENE_FILLER.has(w) && !(told && fold(told) === w))) && (own || !rest || left !== bare.trim()) ? 'order' : 'ask';
}
/** The phrases that run a built-in scene. */
export const builtIn = (name: string): readonly string[] => SCENES.find(([n]) => n === name)?.[1] ?? [];
/** Words that change what a switch command means: never act on them here. */
const BLOCK = new Set(
  'khong dung chua chang neu khi sau luc truoc gio phut giay tieng mai dont not never if when after before until at minute minutes hour hours tomorrow tonight is are was were did does'.split(' '),
);

/**
 * What already happened, a fault, or a who/how/where question (finding 61): "tôi vừa bật đèn", "đèn tự tắt", "the light
 * keeps turning on", "how do I turn on the light", "tôi ngủ dậy rồi", "can't sleep". No switch or scene acts on them here.
 * Folded, "ngủ dậy" is "ngủ đây" ("tôi đi ngủ đây"): "tôi ngủ dậy rồi" is caught by its "rồi" instead.
 */
const PAST = [
  'vua', 'da', 'tu', 'thuc day', 'mat ngu', 'ngu trua', 'kho', 'ai', 'sao', 'o dau',
  'how', 'who', 'why', 'where', 'turned', 'switched', 'keeps', 'keep', 'kept', 'itself', 'cant', 'cannot',
];
/** "học bài xong", "tôi học xong rồi": a segment that ends in rồi / xong is done, not to do (mid-sentence they join requests). */
const done = (seg: string) => PAST.some((w) => has(seg, w)) || / (?:roi|xong)$/.test(` ${seg}`) || QUESTION.test(` ${seg} `);

/**
 * Later, not now (finding 57): phrases, since "tối" alone is also "tôi". Not a bare "night" or "morning": "good night" is
 * the Sleep scene, and not a bare "nữa": "bật thêm đèn nữa" is "one more", now. The LLM (or the reminder parser) takes these.
 */
const LATER = ['toi nay', 'sang nay', 'trua nay', 'chieu nay', 'dem nay', 'lat nua', 'ti nua', 'chut nua', 'later', 'soon', 'in a bit', 'this evening', 'this afternoon', 'this morning', 'evening', 'afternoon'];

/** A read here gives today's value only: advice, comparison, cause, past and future are the LLM's ("có nên mặc áo khoác"). */
// "trong lành" (fresh) folds to the same letters as "lạnh" (cold): the classifier cannot tell them apart
// "tủ lạnh" is a fridge: "tủ lạnh còn gì ăn không" was answered with the bedroom's temperature
// "âm lượng" (volume) reads close to "chất lượng (không khí)": a volume command is never a CO₂ reading
const READ_BLOCK = ['am luong', 'volume', 'trong lanh', 'tu lanh', 'nen', 'hon', 'tai sao', 'vi sao', 'lam sao', 'hom qua', 'ngay mai', 'du bao', 'should', 'than', 'why', 'yesterday', 'tomorrow', 'forecast'];

/**
 * A device list needs a device or an on/off-state word (review r2 R1): "những gì" alone is as close to "những gì đang bật"
 * as "dựa vào những gì em nhớ", "những gì cần mua", "em giúp được những gì", and those are the LLM's (memory, lists, help).
 */
const LIST_WORDS = ['thiet bi', 'device', 'devices', 'dang bat', 'dang mo', 'dang chay', 'dieu khien', 'switched on', 'turned on', 'running'];
/** Asking for advice or an opinion ("chiều nay tôi nên làm gì", "em nghĩ sao"): never a mere remark beside a command. */
const ADVICE = / (?:nen \S+(?: \S+)? gi|lam gi|nghi sao|nghi the nao|should i|what do you think) /;
/** About what VEGAS remembers or knows ("dựa vào những gì em nhớ"): the LLM answers it with the memory (local Ollama). */
const MEMORY = /(?:^|\s)(?:em|bạn|vegas?) (?:có )?(?:nhớ|biết)(?=\s|$)|\byou (?:remember|know)\b/u;

/**
 * Room words people say for rooms whose meta name is English ("bếp" for Kitchen, finding 58), used only when the home has
 * that room: "bật đèn bếp" then looks for a kitchen light (there is none: the LLM), not any light.
 */
const ROOM_WORDS: Record<string, string[]> = {
  kitchen: ['nha bep', 'bep'],
  bedroom: ['phong ngu'],
  livingroom: ['phong khach'],
  balcony: ['ban cong'],
  bathroom: ['nha tam', 'phong tam', 'nha ve sinh'],
};
/** Words a switch command may hold besides the device and the room: fillers, verbs and the words of the on/off examples. */
let vocab: Set<string> | null = null;
const switchVocab = () =>
  (vocab ??= new Set([...FILLERS, ...'u uh ok okay gium dum for me my up chut ti'.split(' '), ...[...FILLER_PHRASES, ...ON, ...OFF, ...ALL, ...IT, ...EXAMPLES.on, ...EXAMPLES.off].flatMap((x) => fold(x).split(' '))]));

const has = (s: string, p: string) => p !== '' && ` ${s} `.includes(` ${p} `);
const without = (s: string, phrases: readonly string[]) => phrases.reduce((t, p) => ` ${t} `.split(` ${p} `).join(' ').trim(), s);
/** Names of things and places say which device or room, not what to do: the classifier never sees them. */
const NAMES = ['phong khach', 'phong ngu', 'ban cong', 'ngoai troi', 'o cam', 'bep', 'den', 'hom nay', 'living room', 'bedroom', 'balcony', 'kitchen', 'outside', 'light', 'lamp', 'plug', 'socket'];
/** What the classifier sees: no filler ("vega ơi", "giúp mình", "nhé") and no device or room names. */
const core = (folded: string, names: readonly string[] = []) =>
  without(without(folded, FILLER_PHRASES), [...names, ...NAMES].sort((a, b) => b.length - a.length))
    .split(' ')
    .filter((w) => w && !FILLERS.has(w))
    .join(' ');

function features(s: string): Map<string, number> {
  const f = new Map<string, number>();
  const add = (k: string) => f.set(k, (f.get(k) ?? 0) + 1);
  const words = s.split(' ').filter(Boolean);
  words.forEach((w, i) => {
    add(`#${w}`);
    if (i > 0) add(`#${words[i - 1]}_${w}`); // "độ ẩm" is humidity, "độ" alone is temperature
    const p = ` ${w} `;
    for (let j = 0; j + 3 <= p.length; j++) add(p.slice(j, j + 3));
  });
  return f;
}

interface Model {
  idf: Map<string, number>;
  rows: { intent: Intent; v: Map<string, number> }[];
}
let model: Model | null = null;

function vector(f: Map<string, number>, idf: Map<string, number>): Map<string, number> {
  const v = new Map<string, number>();
  let n = 0;
  for (const [k, tf] of f) {
    const w = (1 + Math.log(tf)) * (idf.get(k) ?? 0);
    if (w > 0) {
      v.set(k, w);
      n += w * w;
    }
  }
  n = Math.sqrt(n) || 1;
  for (const [k, w] of v) v.set(k, w / n);
  return v;
}

function build(): Model {
  const docs = Object.entries(EXAMPLES).flatMap(([intent, xs]) => xs.map((x) => ({ intent: intent as Intent, f: features(core(fold(x))) })));
  const df = new Map<string, number>();
  for (const d of docs) for (const k of d.f.keys()) df.set(k, (df.get(k) ?? 0) + 1);
  const idf = new Map([...df].map(([k, n]) => [k, Math.log((docs.length + 1) / (n + 1)) + 1]));
  return { idf, rows: docs.map((d) => ({ intent: d.intent, v: vector(d.f, idf) })) };
}

/** The closest example's intent and its cosine similarity (0..1). `names`: this home's device and room names (folded). */
export function classify(text: string, names: readonly string[] = []): { intent: Intent; score: number } {
  model ??= build();
  const v = vector(features(core(fold(text), names)), model.idf);
  let best: { intent: Intent; score: number } = { intent: 'none', score: 0 };
  for (const r of model.rows) {
    let s = 0;
    for (const [k, w] of v) s += w * (r.v.get(k) ?? 0);
    if (s > best.score) best = { intent: r.intent, score: s };
  }
  return best;
}

/** The longest phrase of `names` found in `s`, and what it names; several values when the phrase is shared. */
function longest<T>(s: string, names: Map<string, T[]>): T[] {
  let best = '';
  for (const p of names.keys()) if (p.length > best.length && has(s, p)) best = p;
  return best ? names.get(best)! : [];
}

/** Returns tool calls for `text`, or null when this tier is not sure (the LLM then decides). */
export function routeIntent(text: string, reg: Registry, opts: LocalOptions): ToolCall[] | null {
  const switches = reg.switches();
  const devices = new Map<string, string[]>();
  const rooms = new Map<string, string[]>();
  for (const d of reg.all()) {
    for (const n of [d.room, d.roomName ? fold(d.roomName) : '']) if (n) rooms.set(n, [d.room]);
    if (d.on === undefined) for (const a of d.aliases) rooms.set(fold(a), [d.room]);
    for (const w of ROOM_WORDS[d.room] ?? []) if (!rooms.has(w)) rooms.set(w, [d.room]);
  }
  for (const d of switches) {
    for (const p of new Set(withPlurals([...d.aliases.map(fold), d.id, `${fold(d.roomName ?? d.room)} ${d.id}`]))) {
      if (p) devices.set(p, [...new Set([...(devices.get(p) ?? []), d.key])]);
    }
  }

  // a comma-separated piece may be context ("trời tối rồi, bật đèn lên"); pieces joined by "và", "rồi" are all requests
  const pieces = dropOpener(text)
    .replace(/n['’]t(?=\s|$)/gi, 'nt') // "don't" folds to "don t", which would hide the "dont" in BLOCK
    .split(/[,;.!?\n]+/)
    .map(fold)
    .filter(Boolean)
    .flatMap((seg) => {
      const parts = seg.split(SPLIT).map((p) => p.trim()).filter(Boolean);
      return parts.map((s) => ({ s, seg, alone: parts.length === 1, ...classify(s, [...devices.keys(), ...rooms.keys()]) }));
    });
  if (pieces.length === 0 || negated(text) || MEMORY.test(text.normalize('NFC').toLowerCase())) return null;

  const verb = (s: string) => {
    // "bắt đầu" is not "bật", "tất cả" is not "tắt", and "làm ơn" folds to "lam on": not the English "on"
    const t = without(s, ['bat dau', ...FILLER_PHRASES, ...ALL]);
    return { on: ON.some((p) => has(t, p)), off: OFF.some((p) => has(t, p)) };
  };
  const acts = (p: (typeof pieces)[number]) => !['none', 'list', 'temp', 'humidity', 'co2'].includes(p.intent) && p.score >= ACT_SCORE;
  const action = pieces.some(acts);
  // next to a switch or a scene, a remark ("phòng khách tối quá", "sợ cháy") counts as a question only if it clearly is one
  const context = (p: (typeof pieces)[number]) => {
    const v = verb(p.s);
    if (!p.alone || v.on || v.off || /\d/.test(p.s) || ADVICE.test(` ${p.s} `)) return false;
    if (p.intent === 'on' || p.intent === 'off') return true; // about a switch but no verb: "phòng khách sáng quá", "đèn thế nào"
    return p.score < (p.intent === 'none' ? NONE_SCORE : action && !acts(p) ? CONTEXT_READ_SCORE : MIN_SCORE);
  };
  const ctxRoom = pieces.filter(context).map((p) => longest(p.s, rooms)[0]).find(Boolean) ?? null;

  const calls: ToolCall[] = [];
  for (const p of pieces) {
    if (context(p)) continue;
    if (p.intent === 'none' || p.score < MIN_SCORE || READ_BLOCK.some((w) => has(p.s, w))) return null;
    const room = longest(p.s, rooms)[0] ?? ctxRoom;
    if (p.intent === 'temp' || p.intent === 'humidity' || p.intent === 'co2') {
      // "mặt trời cách trái đất bao xa", "bực quá": folded, "mặt" is "mát" and "bực" is "bức"
      const nfc = text.normalize('NFC');
      let about = /(?<!\p{L})m[ặắấậ]t(?!\p{L})/iu.test(nfc) ? p.s.replace(/\bmat\b/g, ' ') : p.s;
      if (/(?<!\p{L})bực(?!\p{L})/iu.test(nfc)) about = about.replace(/\bbuc\b/g, ' ');
      if (!ABOUT[p.intent].test(` ${about} `)) return null; // "cái đó mấy giờ", "đói quá", "what is a black hole": only the letters are close
      calls.push({ name: 'get_sensor', args: { metric: p.intent, room: room ?? opts.defaultRoom } });
      continue;
    }
    if (p.intent === 'list') {
      if (!LIST_WORDS.some((w) => has(p.s, w))) return null; // also "xoá hết danh sách mua sắm": the shopping list
      calls.push({ name: 'list_devices', args: {} });
      continue;
    }
    if (p.score < ACT_SCORE || done(p.seg)) return null;
    // "học bài 25 phút": the length is the one number a scene may carry
    const m = p.intent === 'focus' ? / (\d{1,3}) (phut|p|minutes|minute|mins|min|tieng|gio|hours|hour|h)(?= )/.exec(` ${p.s} `) : null;
    if (m && / nua /.test(` ${p.s} `.slice(m.index + m[0].length)) && !has(p.s, 'them')) return null; // "30 phút nữa học bài": a time to come
    const rest = m ? ` ${p.s} `.replace(m[0], ' ') : p.s;
    if (/\d/.test(rest) || without(rest, ['bay gio', 'co2']).split(' ').some((w) => BLOCK.has(w)) || LATER.some((w) => has(rest, w))) return null;
    if (p.intent === 'sleep' || p.intent === 'focus') {
      if (asksFor(text) || STOP.some((w) => has(p.s, w)) || sceneOrder(p.s, p.intent, builtIn(p.intent), text) !== 'order') return null;
      const minutes = m ? Number(m[1]) * (/^(tieng|gio|hours|hour|h)$/.test(m[2]!) ? 60 : 1) : undefined;
      if (minutes !== undefined && (minutes < 1 || minutes > 180)) return null;
      calls.push({ name: 'run_scene', args: { name: p.intent, ...(minutes && { minutes }) } });
      continue;
    }
    // a switch: the verb must be said and agree with the meaning, and never in a question ("đèn nào đang bật")
    if (asks(p.s, text)) return null;
    const v = verb(p.s);
    const want = p.intent === 'on';
    if (v.on === v.off || v.on !== want) return null;
    const all = ALL.some((a) => has(p.s, a));
    const recent = (opts.recent?.devices ?? []).filter((k) => switches.some((d) => d.key === k));
    let keys = longest(p.s, devices);
    if (keys.length === 0) keys = all ? switches.map((d) => d.key) : IT.some((w) => has(p.s, w)) ? recent : [];
    if (room) keys = keys.filter((k) => reg.get(k)!.room === room); // "phòng ngủ tối quá, bật đèn": not the living room's
    if (keys.length === 0 || (keys.length > 1 && !all)) return null;
    // "tắt đèn pin", "bật đèn xe", "tắt đèn nhà tắm": another thing or a room this home does not have (finding 58)
    const names = [...devices.keys(), ...rooms.keys()].sort((a, b) => b.length - a.length);
    if (without(p.s, names).split(' ').some((w) => w && !switchVocab().has(w))) return null;
    for (const device of keys) calls.push({ name: 'set_device', args: { device, on: want } });
  }
  return calls.length > 0 && !(asksBack(text) && acting(calls)) ? calls : null;
}
