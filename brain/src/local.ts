import { AC_MAX_C, AC_MIN_C, START_NAME, WATER_MAX_S } from '@vega/contract';
import { asksMeaning } from './said';
import type { AcMode, FanSpeed, MediaKey, PcAction, PcApp, PcQueryWhat } from '@vega/contract';
import { L } from './assistant';
import type { Lang } from './assistant';
import { GREETING, dayPart, greetVi, startsDay } from './greet';
import { asksFor, clip, fold } from './text';
import { acs, cap, doors, label, roomLabel } from './registry';
import type { Device, Metric, Registry } from './registry';
import { SITES } from './tools';
import type { SceneName, ScreenPart, ToolCall } from './tools';

/**
 * Local router (no LLM, works offline): understands everyday device commands in Vietnamese and English.
 * Every clause must be understood completely: once the phrases it knows are taken out, only filler words may be
 * left. Anything else (a negation, a time, a word it does not know) sends the whole command to the LLM instead,
 * so "đừng bật đèn" or "bật đèn sau 5 phút" are never executed as "bật đèn".
 */

/** The built-in scenes and the folded phrases that run them (scenes.ts keeps the owner's scenes off these). */
export const SCENES: [SceneName, string[]][] = [
  ['sleep', ['di ngu', 'ngu thoi', 'chuc ngu ngon', 'che do ngu', 'good night', 'goodnight', 'bedtime', 'go to sleep', 'sleep mode', 'sleep']],
  ['focus', ['che do tap trung', 'che do lam viec', 'che do hoc', 'bat dau lam viec', 'bat dau hoc', 'tap trung', 'focus mode', 'focus', 'pomodoro', 'deep work']],
];
const CI: [('ci_explain' | 'ci_status' | 'system_status'), string[]][] = [
  ['ci_explain', ['tai sao build loi', 'vi sao build loi', 'sao build loi', 'tai sao ci fail', 'vi sao ci fail', 'tai sao fail', 'vi sao fail', 'sao lai fail', 'sao fail', 'giai thich loi build', 'giai thich loi', 'why did the build fail', 'why did ci fail', 'why did it fail', 'explain the error', 'explain the failure']],
  ['ci_status', ['tinh trang build', 'trang thai build', 'tinh trang ci', 'trang thai ci', 'build the nao', 'ci the nao', 'build status', 'ci status', 'builds', 'build', 'ci']], // "thế nào" is a filler phrase: "ci thế nào" leaves "ci"
  ['system_status', ['trang thai he thong', 'tinh trang he thong', 'system status', 'he thong', 'trang thai', 'tinh trang', 'status']], // "/status"
];
/** Personal assistant (M4): questions that read, and the reminder / Focus controls. Checked before scenes and devices. */
const INFO: [ToolCall, string[]][] = [
  [{ name: 'look', args: { live: true } }, ['xem camera truc tiep', 'camera truc tiep', 'xem camera', 'mo camera', 'bat camera', 'live camera', 'camera live', 'show the camera', 'open the camera', 'show me the camera']],
  [{ name: 'look', args: {} }, ['tren ban co nhung gi', 'tren ban co gi', 'ban co gi', 'camera thay gi', 'camera dang thay gi', 'nhin ban xem', 'nhin xem', 'what s on the desk', 'whats on the desk', 'what is on the desk', 'what s on my desk', 'what do you see', 'look at the desk', 'look at my desk']],
  [{ name: 'set_home', args: {} }, ['day la nha cua toi', 'day la nha', 'nha toi o day', 'nha o day', 'dat nha o day', 'luu vi tri nha', 'set home here', 'this is home', 'home is here']],
  [{ name: 'locate', args: {} }, ['toi dang o dau', 'toi o dau', 'minh dang o dau', 'minh o dau', 'dien thoai o dau', 'dien thoai cua toi o dau', 'vi tri cua toi', 'vi tri dien thoai', 'vi tri', 'where am i', 'where is my phone', 'wheres my phone', 'my location', 'locate my phone', 'find my phone']],
  // the door lock (brief 0025): "ai vừa mở cửa" before "mở cửa", which always asks for confirmation
  [{ name: 'door_status', args: {} }, ['cua da khoa chua', 'cua khoa chua', 'cua co khoa khong', 'cua dang khoa khong', 'ai vua mo cua', 'ai mo cua', 'is the front door locked', 'is the door locked', 'who opened the door', 'door status']],
  [{ name: 'unlock_door', args: {} }, ['mo khoa cua chinh', 'mo khoa cua', 'mo cua chinh', 'mo cua', 'unlock the front door', 'unlock the door', 'open the front door', 'open the door', 'unlock door']],
  [{ name: 'briefing', args: {} }, ['ban tin sang', 'tom tat hom nay', 'tom tat buoi sang', 'tom tat ngay', 'morning briefing', 'daily briefing', 'briefing', 'tom tat']],
  // "what can you do" reads "what do": "can you" is a filler phrase, gone before this
  [{ name: 'help', args: {} }, ['ban co the lam duoc nhung gi', 'ban co the lam duoc gi', 'ban lam duoc nhung gi', 'ban co the lam gi', 'ban giup duoc gi', 'giup duoc gi', 'biet lam nhung gi', 'biet lam gi', 'co nhung tinh nang gi', 'co tinh nang gi', 'ban lam duoc gi', 'lam duoc nhung gi', 'co the lam gi', 'lam duoc gi', 'tro giup', 'huong dan', 'what do', 'help']],
  [{ name: 'list_reminders', args: {} }, ['danh sach nhac nho', 'danh sach bao thuc', 'danh sach hen gio', 'nhac nho cua toi', 'bao thuc cua toi', 'hen gio cua toi', 'nhung loi nhac', 'loi nhac', 'nhac nho', 'my reminders', 'list reminders', 'list my reminders', 'reminders', 'my alarms', 'list alarms', 'alarms', 'my timers', 'list timers', 'timers']],
  [{ name: 'snooze', args: {} }, ['nhac lai sau', 'hoan bao thuc', 'hoan chuong', 'hoan nhac', 'snooze']],
  [{ name: 'focus_stop', args: {} }, ['dung tap trung', 'ket thuc tap trung', 'huy tap trung', 'thoi tap trung', 'stop focusing', 'stop focus', 'end focus']],
  [{ name: 'mail_list', args: {} }, ['mail chua doc', 'thu chua doc', 'email moi', 'mail moi', 'thu moi', 'hop thu', 'unread emails', 'unread email', 'unread mail', 'new emails', 'new email', 'new mail', 'any mail', 'inbox', 'emails', 'email', 'mail', 'gmail']],
  [{ name: 'weather', args: {} }, ['du bao thoi tiet', 'thoi tiet', 'du bao', 'troi co mua khong', 'co mua khong', 'troi mua', 'weather forecast', 'weather', 'forecast', 'will it rain', 'is it raining']],
];
const CALENDAR = ['lich lam viec', 'lich hen', 'lich trinh', 'su kien', 'lich', 'what s on', 'whats on', 'calendar', 'agenda', 'schedule', 'meetings', 'events'];
const CANCEL_REMINDER = ['huy loi nhac', 'xoa loi nhac', 'huy nhac nho', 'xoa nhac nho', 'huy bao thuc', 'xoa bao thuc', 'tat bao thuc', 'huy hen gio', 'xoa hen gio', 'huy nhac', 'xoa nhac', 'cancel reminder', 'delete reminder', 'remove reminder', 'cancel alarm', 'delete alarm', 'cancel timer', 'delete timer'];
/** The time and date, answered offline. "bây giờ" and "is it" are filler phrases, already gone. */
const DATE = ['hom nay la ngay may thang may', 'hom nay la ngay bao nhieu thang may', 'hom nay ngay may thang may', 'hom nay ngay bao nhieu thang may', 'hom nay la thu may ngay may', 'hom nay la thu may ngay bao nhieu', 'hom nay thu may ngay bao nhieu', 'hom nay thu may ngay may', 'hom nay la ngay bao nhieu', 'hom nay ngay bao nhieu', 'hom nay la thu may', 'hom nay la ngay may', 'hom nay thu may', 'hom nay ngay may', 'ngay bao nhieu', 'today s date', 'todays date', 'what day', 'what date', 'the date', 'thu may', 'ngay may thang may', 'ngay may'];
const TIME = ['may gio roi ay', 'may gio roi ta', 'gio nay la may gio', 'gio la may gio', 'dong ho may gio', 'may gio roi', 'cho biet gio', 'bao gio roi', 'xem gio', 'what time', 'the time', 'may gio'];
/** The admin page (brief 0037): "làm sao để tôi mở admin", "trang quản trị ở đâu". */
const ADMIN = ['dia chi trang quan tri', 'trang quan tri o dau', 'mo trang quan tri', 'vao trang quan tri', 'trang quan tri', 'dia chi admin', 'admin o dau', 'mo admin', 'vao admin', 'trang admin', 'open the admin page', 'open admin', 'admin page', 'admin'];
const HOW = ['lam sao de', 'lam the nao de', 'lam sao', 'cach', 'how do i', 'how to', 'where is', 'where s'];
/** Words that may trail a question that only reads ("có mail gì mới không"); never taken next to a device command. */
/** The plant waterer (brief 0025): "độ ẩm đất" before the room humidity. */
const PLANT_ASK = ['cay co can tuoi khong', 'cay can tuoi khong', 'can tuoi cay khong', 'dat co kho khong', 'dat kho chua', 'do am dat', 'does the plant need water', 'is the soil dry', 'soil moisture'];
const WATER = ['tuoi nuoc cho cay', 'tuoi cay', 'water the plants', 'water the plant', 'water plants', 'water plant'];
/** Enrol / delete a finger of the door lock: local only, and the device still waits for the button inside. */
const FINGER: [('enroll' | 'delete'), string[]][] = [
  ['enroll', ['dang ky van tay', 'them van tay', 'enroll fingerprint', 'enroll finger', 'add fingerprint']],
  ['delete', ['xoa van tay', 'delete fingerprint', 'delete finger', 'remove fingerprint']],
];
/** The air conditioner (brief 0032): its name in the clause, then what to set. Checked first: "lạnh", "mấy độ" are its words here. */
const AC_NAMES = ['may dieu hoa', 'dieu hoa', 'may lanh', 'air conditioner', 'air con', 'aircon', 'the ac', 'ac'];
const AC_LEARN = ['hoc lai remote', 'hoc remote', 'learn the remote', 'learn remote'];
const AC_ASK = ['dang bao nhieu do', 'dang may do', 'bao nhieu do', 'may do', 'dang bat khong', 'co bat khong', 'bat chua', 'tat chua', 'trang thai', 'status'];
const AC_UP = ['tang len', 'tang', 'warmer', 'up'];
const AC_DOWN = ['giam xuong', 'giam', 'ha', 'cooler', 'down'];
/** Fan speeds before modes: "quạt mạnh" is a speed, "chế độ quạt" a mode. */
const AC_FAN: [FanSpeed, string[]][] = [
  ['high', ['quat manh', 'gio manh', 'fan high', 'high fan']],
  ['medium', ['quat trung binh', 'quat vua', 'gio vua', 'fan medium']],
  ['low', ['quat nhe', 'quat yeu', 'gio nhe', 'fan low', 'low fan']],
  ['auto', ['quat tu dong', 'gio tu dong', 'fan auto']],
];
const AC_MODE: [AcMode, string[]][] = [
  ['cool', ['lam lanh', 'lanh', 'cooling', 'cool']],
  ['heat', ['suoi am', 'suoi', 'heating', 'heat']],
  ['dry', ['hut am', 'kho', 'dry']],
  ['fan', ['chi quat', 'quat', 'fan only', 'fan']],
  ['auto', ['tu dong', 'auto']],
];
const AC_TAIL = ['nhiet do', 'temperature', 'che do', 'mode', 'temp', 'len', 'xuong', 'muc', 'set', 'to', 'at'];

/** Open and play (brief 0031). An app or a site is only opened with one of these verbs next to it. */
const APPS: [PcApp, string[]][] = [
  ['chrome', ['google chrome', 'chrome', 'trinh duyet']],
  ['edge', ['microsoft edge', 'edge']],
  ['firefox', ['firefox']],
  ['spotify', ['spotify']],
  ['vscode', ['visual studio code', 'vs code', 'vscode']],
  ['notepad', ['notepad']],
  ['calculator', ['may tinh bo tui', 'calculator']], // never "máy tính": that is the PC itself
  ['explorer', ['file explorer', 'quan ly file', 'explorer', 'thu muc']],
  ['settings', ['cai dat', 'settings']],
  ['terminal', ['terminal', 'powershell']],
  ['word', ['microsoft word', 'word']],
  ['excel', ['microsoft excel', 'excel']],
  ['zalo', ['zalo']],
  ['discord', ['discord']],
  ['steam', ['steam']],
];
const APP_PHRASES = new Map(APPS.flatMap(([app, names]) => names.map((n): [string, PcApp] => [n, app])));
/** "Edge", "VS Code", "máy tính bỏ túi": the PC_APPS key pc-agent turns into the program's exe (review of 0041, B1); null for any other name. */
export const pcAppKey = (name: string): PcApp | null => APP_PHRASES.get(fold(name).trim()) ?? null;
const SITE_PHRASES = new Map(SITES.flatMap((s) => s.names.map((n): [string, string] => [n, s.url])));
const OPEN = ['mo ung dung', 'mo trang web', 'khoi dong', 'mo trang', 'vao trang', 'truy cap', 'mo app', 'open', 'launch', 'start', 'chay', 'mo', 'vao', 'bat'];
const OPEN_TAIL = ['tren may tinh', 'tren pc', 'on the computer', 'on my pc', 'on the pc', 'ung dung', 'trang web', 'app', 'web', 'len', 'ra'];
/**
 * Questions about the PC (brief 0040, contract v23), answered by pc-agent. "máy" here is the PC. Never a bare "nóng"
 * (the room's temperature), "tình trạng" (the system status) or "tôi đang làm gì" (any small talk): only with the PC or
 * the screen in the phrase.
 */
const PC_ASK: [PcQueryWhat, string[]][] = [
  // v24, before disks: "ổ C đầy vì gì" is about what fills it
  ['space', ['thu muc nao nang nhat', 'thu muc nao lon nhat', 'thu muc nang nhat', 'thu muc lon nhat', 'cai gi chiem dung luong', 'cai gi chiem o', 'day vi gi', 'day vi cai gi', 'whats using my disk', 'what s using my disk', 'what is using my disk', 'whats using my drive', 'what s using my drive', 'what is using my drive', 'whats taking up space', 'what s taking up space', 'what is taking up space', 'biggest folders', 'largest folders']],
  ['screen', ['toi dang lam gi tren may tinh', 'minh dang lam gi tren may tinh', 'toi dang lam gi tren may', 'minh dang lam gi tren may', 'toi dang lam gi tren man hinh', 'minh dang lam gi tren man hinh', 'doc man hinh', 'tren man hinh co gi', 'man hinh dang co gi', 'man hinh co gi', 'what am i doing on the computer', 'what am i doing on my pc', 'what am i doing on my computer', 'what am i doing on the pc', 'read my screen', 'read the screen', 'whats on my screen', 'what is on my screen', 'whats on the screen', 'what is on the screen']],
  ['window', ['cua so nao dang mo', 'dang mo cua so nao', 'cua so dang mo', 'cua so dang o truoc', 'cua so phia truoc', 'which window is open', 'what window is open', 'active window', 'front window']],
  ['apps', ['dang mo nhung app nao', 'dang mo nhung ung dung nao', 'dang chay nhung app nao', 'dang mo app nao', 'dang mo ung dung nao', 'dang chay app nao', 'nhung app nao dang mo', 'app nao dang mo', 'app nao dang chay', 'ung dung nao dang mo', 'ung dung nao dang chay', 'app dang mo', 'app dang chay', 'ung dung dang chay', 'what apps are open', 'which apps are open', 'what apps are running', 'which apps are running', 'running apps', 'open apps']],
  ['disks', ['kiem tra o cung', 'kiem tra o dia', 'dung luong o cung', 'dung luong o dia', 'o cung', 'o dia', 'con bao nhieu dung luong', 'check the disks', 'check disks', 'disk space', 'free space', 'disks', 'drives']],
  ['system', ['may co cham khong', 'may co nong khong', 'may co lag khong', 'may co on khong', 'may cham khong', 'may nong khong', 'may lag khong', 'tinh trang may tinh', 'tinh trang may', 'is my pc slow', 'is the pc slow', 'is the computer slow', 'is the pc hot', 'computer status', 'pc status', 'cpu usage', 'memory usage', 'cpu', 'ram']],
];
/**
 * Brief 0046 (v26): a question about what is on the screen ("cái này là gì", "nút nào để đăng ký", "tóm tắt bài này"): the
 * whole sentence goes to `screen_ask` as said. Checked before the device router ("cái này" is also "it" there), never with
 * the camera or the desk in it (that is `look`), and never a phrase of PC_ASK (those still get the short `screen` answer).
 */
const SCREEN_ASK = [
  'cai nay la gi', 'cai nay la cai gi', 'cai nay nghia la gi', 'cai nay de lam gi', 'cai nay dung de lam gi', 'day la gi', 'day la cai gi', 'cai gi day', 'cai gi the nay',
  'giai thich doan nay', 'giai thich cai nay', 'giai thich cho nay', 'giai thich dong nay', 'giai thich tu nay', 'giai thich trang nay', 'giai thich bai nay', 'giai thich hinh nay',
  'nut nao', 'bam vao dau', 'bam cho nao', 'nhan vao dau', 'nhan cho nao', 'click vao dau', 'click cho nao', 'o dau tren man hinh', 'tren man hinh nay',
  // not a bare "bài này" ("bật lại bài này" is a song), "từ nay" ("từ nay về sau") or "chỗ này"
  // brief 0051: said while pointing at it
  'dich cho nay', 'dich cai nay', 'dich cau nay', 'dich chu nay', 'doc cho nay', 'doc cau nay', 'doc chu nay', 'tom tat cho nay', 'cau nay nghia la gi', 'cau nay la gi', 'cho nay noi gi', 'cho nay viet gi', 'dang tro vao', 'dang chi vao',
  'trang nay', 'doan nay', 'dong nay', 'hinh nay', 'bai nay noi', 'bai nay viet', 'bai nay la gi', 'tu nay la gi', 'tu nay nghia la gi', 'cho nay la gi', 'cho nay nghia la gi',
  'doc doan',
  // brief 0053: translated in place, a light on what the mouse is on
  'dich man hinh', 'dich ca man hinh', 'dich toan bo man hinh', 'dich het man hinh', 'dich ca trang', 'dich toan bo trang', 'soi cho nay', 'soi doan nay', 'soi cai nay', 'soi vao day', 'soi vao cho nay',
  // said of a deadline in a message or on a course page
  'ghi han nay', 'luu han nay', 'them han nay', 'ghi lai han nay', 'luu lai han nay', 'ghi cai han nay', 'luu cai han nay', 'ghi han nop nay', 'luu han nop nay', 'ghi deadline nay', 'luu deadline nay', 'them deadline nay', 'ghi lai deadline nay', 'note deadline nay', 'save this deadline', 'add this deadline',
  'what is this', 'what s this', 'whats this', 'explain this', 'which button', 'what button', 'where do i click', 'where should i click', 'where do i press',
  'translate this', 'translate the screen', 'translate my screen', 'translate the page', 'spotlight this', 'pointing at',
  'this page', 'this article', 'this paragraph', 'this word', 'this picture',
];
const NOT_SCREEN = ['camera', 'tren ban', 'ban co', 'desk'];
/**
 * Brief 0046: read what is on the screen. "Đọc cái này cho tôi" means read it and sum it up; the text itself only when asked
 * ("đọc hết", "đọc nguyên văn"), a part at a time ("đọc tiếp"); "phần sau nói gì" sums up the part not read yet. Checked
 * before SCREEN_ASK. A phrase of `exact` must be the whole sentence ("đọc hết tin tức" is not the screen).
 */
const SCREEN_READ: [ScreenPart, string[], string[]][] = [
  ['rest', ['phan sau noi gi', 'phan tiep theo noi gi', 'phan tiep noi gi', 'doan sau noi gi', 'doan tiep theo noi gi', 'phan con lai noi gi', 'phia duoi noi gi', 'ben duoi noi gi', 'what does the next part say', 'what does the rest say', 'what comes next on the page'], []],
  ['next', ['doc tiep', 'keep reading', 'continue reading', 'read on'], ['tiep tuc doc']],
  ['all', ['doc het bai', 'doc het trang', 'doc het tai lieu', 'doc het noi dung', 'doc het cho toi', 'doc het cho minh', 'doc het di', 'doc toan bo', 'doc nguyen van', 'doc ca bai', 'doc ca trang', 'doc tu dau', 'doc to', 'read it all', 'read the whole', 'read everything', 'read it word for word', 'read it out'], ['doc het']],
  ['summary', ['tom tat man hinh', 'tom tat cai nay', 'tom tat tai lieu', 'tom tat trang', 'tom tat bai', 'tom tat noi dung', 'doc cai nay', 'doc tai lieu', 'doc bai', 'doc trang nay', 'doc roi tom tat', 'doc va tom tat', 'doc giup toi cai nay', 'doc giup minh cai nay', 'summarize my screen', 'summarise my screen', 'summarize this', 'summarise this', 'summarize the page', 'summarise the page', 'read this'], []],
];
export function screenRead(text: string): ToolCall | null {
  const f = fold(dropOpener(text)).trim();
  if (NOT_SCREEN.some((p) => ` ${f} `.includes(` ${p} `))) return null;
  const hit = SCREEN_READ.find(([, any, exact]) => exact.includes(f) || any.some((p) => ` ${f} `.includes(` ${p} `)));
  return hit ? { name: 'screen_read', args: { part: hit[0] } } : null;
}
export function screenQuestion(text: string): ToolCall | null {
  const f = ` ${fold(dropOpener(text))} `;
  if (!SCREEN_ASK.some((p) => f.includes(` ${p} `)) || NOT_SCREEN.some((p) => f.includes(` ${p} `))) return null;
  if (PC_ASK.some(([, phrases]) => phrases.some((p) => f.trim() === p))) return null;
  return { name: 'screen_ask', args: { question: clip(text, 300) } };
}
/** Brief 0043: the day's PC journal, read or cleared (the clearing waits for Confirm). */
const JOURNAL: ['today' | 'time' | 'clear', string[]][] = [
  ['clear', ['xoa nhat ky may tinh', 'xoa het nhat ky', 'xoa nhat ky', 'clear my pc journal', 'clear my journal', 'clear the journal', 'delete my journal']],
  // how long, not what: without the journal it must not be answered with the uptime as if it were the time used
  ['time', ['hom nay toi da dung may tinh bao lau', 'hom nay toi dung may tinh bao lau', 'hom nay minh dung may tinh bao lau', 'hom nay toi dung may bao lau', 'hom nay minh dung may bao lau', 'toi da dung may tinh bao lau', 'toi dung may tinh bao lau', 'minh dung may tinh bao lau', 'dung may tinh bao lau', 'dung may bao lau', 'thoi gian dung may tinh hom nay', 'thoi gian dung may hom nay', 'how long did i use the pc today', 'how long did i use my pc today', 'how long have i used the pc today', 'how long have i used my pc today', 'how long was i on the pc today', 'pc screen time today', 'screen time today']],
  ['today', ['hom nay toi da lam gi tren may tinh', 'hom nay toi lam gi tren may tinh', 'hom nay toi da lam gi', 'hom nay minh da lam gi', 'hom nay toi lam gi', 'hom nay minh lam gi', 'nhat ky may tinh hom nay', 'what did i do today', 'what have i done today', 'what did i do on my pc today']],
];
/**
 * "mở lại AI riêng", "bật Ollama": the PC's own AI, which the owner may have closed (a game). pc-agent opens it from its
 * Start Menu shortcut; nothing else here ever does. The whole sentence only: "có nên mở lại Ollama không" asks.
 */
export const OLLAMA = 'Ollama';
const OPEN_AI =
  /^(?:(?:hey )?vegas? (?:oi )?)?(?:em )?(?:mo|bat|khoi dong|chay|open|start|restart|turn on)(?: lai)?(?: (?:ung dung|app))? (?:ol+ama|o la ma|o lama|(?:con )?ai (?:rieng|cuc bo|tren may|cua may|cua toi)(?: tinh)?|(?:my |your |the )?(?:own |private |local )ai)(?: (?:len|di|nhe|nha|voi|giup|toi|em|minh|cho|ho|ngay|tren may tinh|again|please))*$/;

/** "khoá máy tính", "lock my pc" (v24, with no AI too): pc_power, held for the owner's Confirm. Always with the PC named. */
const PC_POWER: [PcAction, string[]][] = [
  ['lock', ['khoa man hinh may tinh', 'khoa may tinh', 'khoa pc', 'lock my computer', 'lock the computer', 'lock my pc', 'lock the pc']],
  ['sleep', ['cho may tinh ngu', 'cho may tinh di ngu', 'put my computer to sleep', 'put the computer to sleep', 'put my pc to sleep', 'put the pc to sleep']],
  ['shutdown', ['tat may tinh', 'tat pc', 'shut down my computer', 'shut down the computer', 'shut down my pc', 'shut down the pc', 'turn off my computer', 'turn off the computer', 'turn off my pc', 'turn off the pc']],
];
/** "âm lượng 30", "chỉnh âm lượng 50%", "volume 20" (v24): the PC's volume; "tắt tiếng", "bật tiếng": mute on or off. */
const VOLUME = / (?:chinh |dat |de |cho |set (?:the )?)?(?:am luong|volume)(?: (?:len|xuong|ve|o|muc|thanh|to|at))* (\d{1,3})(?: phan tram| percent)? /;
const MUTE = ['tat am thanh', 'tat tieng', 'tat am', 'mute'];
const UNMUTE = ['bat am thanh', 'bat tieng', 'mo tieng', 'unmute'];
/** "ổ C còn bao nhiêu", "drive D": one drive of the disks answer. */
const DRIVE = / (?:o|drive) ([a-z]) /;
/** "ổ đĩa C", which Whisper also writes "ổ đĩa xế" (docs/stt-local.md). Not "ổ đĩa ạ". */
const DISK = / o (?:dia|cung) ([c-h]|xe) /;
const PC_TAIL = ['tren may tinh', 'cua may tinh', 'tren may', 'cua may', 'may tinh', 'tren pc', 'on the computer', 'on my computer', 'on my pc', 'on the pc', 'how much space', 'how much', 'kiem tra', 'dung luong', 'con lai', 'con', 'xem', 'check', 'may', 'pc', 'computer', 'space', 'left', 'free'];

/**
 * "mở <phần mềm>" (v23): any installed program, by the name pc-agent looks up among its Start Menu shortcuts. The agent
 * tries it last, and only with no AI: an AI has the `open.start` tool and knows "mở lịch", "mở cảnh xem phim" are not
 * programs. Only with the verb first, and never a name that is a device, a room, the PC, a page, a time or "it". Not
 * "chạy" or "start": "chạy lại build", "start a timer".
 */
const START_VERB = /^(?:(?:vegas?\s+ơi|hey\s+vegas?|vegas?)[\s,]+)?(?:mở ứng dụng|mở phần mềm|mở chương trình|mở app|khởi động|mở|open|launch)\s+(.+)$/iu;
const START_TAIL = /(?:\s+(?:trên máy tính|trên máy|trên pc|on the computer|on my pc|on the pc|lên|ra|giúp tôi|giúp mình|giúp em|giùm|dùm|cho tôi|cho mình|đi|nhé|nha|với|please))+$/iu;
const NOT_APP = ['den', 'quat', 'o cam', 'dieu hoa', 'may lanh', 'cua', 'cua so', 'rem', 'tivi', 'tv', 'nhac', 'bai', 'video', 'trang', 'web', 'camera', 'may', 'khoa', 'lai', 'the', 'light', 'lights', 'lamp', 'fan', 'plug', 'door', 'window', 'music', 'song', 'page', 'computer', 'pc', 'timer', 'canh', 'lich', 'danh sach', 'bao thuc', 'nhac nho', 'hen gio'];
export function routeStart(text: string, reg: Registry): ToolCall[] | null {
  const m = START_VERB.exec(text.normalize('NFC').trim().replace(/[.!]+$/, ''));
  if (!m) return null;
  const name = m[1]!.replace(START_TAIL, '').trim();
  const f = ` ${fold(name)} `;
  const words = f.trim().split(' ');
  if (!START_NAME.test(name) || words.length > 5 || SPLIT.test(f) || QUESTION.test(f) || / \d+ (?:phut|giay|gio|tieng|minutes?|hours?|seconds?) /.test(f)) return null;
  const known = [...NOT_APP, ...IT, ...reg.all().flatMap((d) => [d.id, d.room, d.roomName ?? '', ...d.aliases].map(fold))].filter(Boolean);
  if (words.every((w) => FILLERS.has(w)) || known.some((p) => f.includes(` ${p} `))) return null;
  return [{ name: 'open', args: { start: name } }];
}

/**
 * "đóng Chrome", "close Spotify", "tắt Zalo" (v24): close a running program by name, held for the owner's Confirm. "tắt"
 * only with an app of the list ("tắt đèn", "tắt nhạc" are not programs); "đóng" and "close" with any name that is not a
 * device, a room or a word of NOT_APP, and only with no AI (`anyName`): "đóng" is also to pay or give ("đóng tiền điện",
 * "đóng góp"), which an AI tells apart.
 */
const CLOSE_VERB = /^(?:(?:vegas?\s+ơi|hey\s+vegas?|vegas?)[\s,]+)?(?:(đóng|tắt|close|quit)(?:\s+(?:ứng dụng|phần mềm|chương trình|app|the app))?)\s+(.+)$/iu;
const NOT_CLOSE = ['tat ca', 'het', 'all', 'everything', 'che do', 'tap trung', 'focus', 'tieng', 'am', 'am thanh', 'man hinh', 'screen', 'tien', 'gop', 'hoc phi', 'phi', 'thue', 'vai', 'phim', 'goi', 'hang', 'thung', 'tab', 'tai khoan'];
export function routeClose(text: string, reg: Registry, anyName = true): ToolCall[] | null {
  const m = CLOSE_VERB.exec(text.normalize('NFC').trim().replace(/[.!]+$/, ''));
  if (!m) return null;
  const name = m[2]!.replace(START_TAIL, '').trim();
  const f = ` ${fold(name)} `;
  if ((fold(m[1]!) === 'tat' || !anyName) && !APP_PHRASES.has(f.trim())) return null;
  const words = f.trim().split(' ');
  if (!START_NAME.test(name) || words.length > 5 || SPLIT.test(f) || QUESTION.test(f)) return null;
  const known = [...NOT_APP, ...NOT_CLOSE, ...IT, ...reg.all().flatMap((d) => [d.id, d.room, d.roomName ?? '', ...d.aliases].map(fold))].filter(Boolean);
  if (words.every((w) => FILLERS.has(w)) || known.some((p) => f.includes(` ${p} `))) return null;
  return [{ name: 'pc_close', args: { app: name } }];
}

/** Only phrases that name the music: "tạm dừng" alone may be about Focus. */
const MEDIA: [MediaKey, string[]][] = [
  // "tạm dừng nhạc" before "dừng nhạc", which is part of it
  ['stop', ['tam dung nhac', 'tam dung bai', 'pause the music', 'pause music', 'dung phat nhac', 'dung nhac', 'tat nhac', 'ngung nhac', 'ngung phat', 'stop the music', 'stop music', 'stop playing']],
  ['play_pause', ['phat tiep nhac', 'phat tiep bai hat', 'phat tiep', 'tiep tuc phat nhac', 'tiep tuc phat', 'tiep tuc nhac', 'tiep tuc bai hat', 'choi tiep nhac', 'nhac chay tiep', 'bat lai nhac', 'mo lai nhac', 'resume the music', 'resume music']],
  ['next', ['bai tiep theo', 'bai tiep', 'chuyen bai', 'doi bai', 'bai khac', 'qua bai', 'next song', 'next track']],
  ['prev', ['bai truoc', 'previous song', 'previous track']],
  ['vol_up', ['nhac to len', 'tang am luong', 'tang tieng len', 'tang tieng', 'tang loa', 'cho to len', 'mo to len', 'to len', 'to hon', 'volume up', 'louder', 'turn it up']],
  ['vol_down', ['nhac nho xuong', 'giam am luong', 'giam tieng xuong', 'giam tieng', 'giam loa', 'nho xuong', 'be lai', 'volume down', 'quieter', 'turn it down']], // never "nhỏ lại": it folds like "nhớ lại"
];
/** "phát bài X": what follows is the song, in the owner's own words (with accents) for the search. */
const PLAY = ['phat bai hat', 'mo bai hat', 'bat bai hat', 'nghe bai hat', 'play some music', 'play the song', 'play music', 'play song', 'phat nhac', 'mo nhac', 'bat nhac', 'nghe nhac', 'phat bai', 'mo bai', 'bat bai', 'nghe bai', 'play'];
/** "mở nhạc trên máy tính": the place is never the song; with no song named it is Spotify on the PC. */
const PLAY_ON_PC = ['tren may tinh', 'tren may', 'tren pc', 'on the computer', 'on my computer', 'on my pc', 'on the pc'];
const PLAY_TAIL = [...PLAY_ON_PC, 'tren youtube', 'on youtube','cho toi nghe', 'cho minh nghe', 'cho toi', 'cho minh', 'giup toi', 'giup minh', 'di nao', 'len', 'di', 'nhe', 'nha', 'voi', 'thoi', 'please'];
/** "mở nhạc" with no song named. */
export const DEFAULT_MUSIC = 'lofi chill music';

/** A play command over the whole text, or null. Words before the verb may only be filler. */
function routePlay(text: string): ToolCall[] | null {
  if (/(?<!\p{L})(?:bài|nhạc)(?: hát)? (?:gì|nào)(?!\p{L})/iu.test(text.normalize('NFC')) && /(?<!\p{L})đang(?!\p{L})/iu.test(text.normalize('NFC'))) return null; // "đang phát bài gì" asks
  const words = text.trim().split(/\s+/);
  const toks = words.flatMap((w, i) => fold(w).split(' ').filter(Boolean).map((t) => ({ t, i })));
  const at = (from: number, phrase: string) => phrase.split(' ').every((p, k) => toks[from + k]?.t === p);
  for (let p = 0; p < toks.length; p++) {
    const verb = PLAY.find((v) => at(p, v));
    if (!verb) {
      if (!FILLERS.has(toks[p]!.t) && !FILLER_PHRASES.some((f) => f.split(' ').includes(toks[p]!.t))) return null;
      continue;
    }
    let end = toks.length;
    let onPc = false;
    for (let cut = true; cut; ) {
      cut = false;
      for (const tail of PLAY_TAIL) {
        const n = tail.split(' ').length;
        // "Buồn khi em đi": the "đi" is the title's own
        if (tail === 'di' && /^(?:em|anh|nguoi)$/.test(toks[end - 2]?.t ?? '') && toks[end - 3]?.t !== 'cho') continue;
        if (end - n >= p + verb.split(' ').length && at(end - n, tail)) {
          end -= n;
          cut = true;
          onPc ||= PLAY_ON_PC.includes(tail);
        }
      }
    }
    const rest = toks.slice(p + verb.split(' ').length, end);
    const query = rest.length ? words.slice(rest[0]!.i, rest.at(-1)!.i + 1).join(' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') : '';
    // "phát nhạc tiếp", "phát bài tiếp theo": no song has that name
    if (/^tiep(?: theo)?$/.test(fold(query))) return [{ name: 'media', args: { key: /theo$/.test(fold(query)) || /bai/.test(verb) ? 'next' : 'play_pause' } }];
    if (!query && onPc) return /nhac|music/.test(verb) ? [{ name: 'open', args: { app: 'spotify' } }] : null;
    if (!query) return /nhac|music/.test(verb) ? [{ name: 'play_music', args: { query: DEFAULT_MUSIC } }] : null;
    return query.length > 200 ? null : [{ name: 'play_music', args: { query } }];
  }
  return null;
}

/** "Mở nhà cho tôi": how speech to text writes "mở nhạc cho tôi". Only with nothing else said: "mở nhà hàng …" is not music. */
function routeMisheardPlay(text: string, reg: Registry): ToolCall[] | null {
  const t = text.normalize('NFC');
  const meant = t.replace(/(?<!\p{L})(mở|bật|phát|nghe) nhà(?!\p{L})/iu, '$1 nhạc');
  if (meant === t || reg.all().some((d) => [d.room, d.id, d.roomName ?? '', ...d.aliases].some((n) => fold(n) === 'nha'))) return null;
  const calls = routePlay(meant);
  return calls?.every((c) => c.name === 'open' || (c.name === 'play_music' && c.args.query === DEFAULT_MUSIC)) ? calls : null;
}

/**
 * INFO entries that act (finding 62): question words after them are never dropped ("mở cửa không?" asks, it does not order),
 * and the door and home ones take no leftover word but a polite one ("mở cửa phòng" is another door, "nhà ở đây không" asks).
 */
const INFO_ACTS = new Set(['unlock_door', 'set_home', 'snooze', 'focus_stop']);
const STRICT = new Set(['unlock_door', 'set_home']);
const POLITE = new Set('vega vegas oi hey hi ok please pls giup gium dum cho minh toi em anh nhe nha ne voi di thoi luon ngay now ra a ah xin hay'.split(' '));
/** The verb that may lead a scene (finding 62b); "tắt chế độ ngủ" stays the LLM's. */
const SCENE_START = ['turn on', 'bat', 'mo', 'vao', 'start'];
/**
 * "chế độ ngủ là gì", "pomodoro để làm gì", "tắt đèn là gì", "mấy giờ đi ngủ", "what does focus do": a question about a
 * scene or an action, never an order to run it (findings 62, 72). Both routers check it on clauses that would act;
 * sensor reads keep "là", "có", "gì" as fillers ("nhiệt độ là bao nhiêu").
 */
export const QUESTION = / (?:la gi|la cai gi|nghia la gi|de lam gi|lam gi|co gi|the nao|ra sao|hoat dong|what is|what does|what s|whats|may gio|khi nao|bao gio|when|cach|bang cach nao|lam sao) /;
/** "chế độ ngủ hả", "…à?" (finding 85): asked back, with its marks ("à" folds like the polite "ạ"). */
export const asksBack = (text: string) => /(?:^|\s)(?:hả|à|hở|hử|nhỉ)[\s?!.]*$/u.test(text.normalize('NFC').toLowerCase());
/** Calls that change something: a question never runs them. */
export const acting = (calls: readonly ToolCall[]) => calls.some((x) => x.name === 'run_scene' || x.name === 'set_device' || STRICT.has(x.name));
/** "dạ tắt đèn giúp em", "vâng, bật đèn": a polite opener, written with its marks ("dạ" folds to "da", which is also "đã"). */
export const dropOpener = (text: string) => text.normalize('NFC').replace(/^\s*(?:(?:dạ|vâng|ừm|ừ)(?=[\s,.!]|$)[\s,.!]*)+/iu, ''); // "dạ vâng", "ừm" (89)
const INFO_TAIL = ['cho xem', 'liet ke', 'co gi', 'cac', 'xem', 'hien', 'moi khong', 'chua doc', 'khong', 'moi', 'nao', 'ra sao', 'sao', 'for me', 'my', 'any', 'do i have', 'have', 'i'];

const METRICS: [Metric, string[]][] = [
  ['humidity', ['do am', 'am hay kho', 'kho hay am', 'am khong', 'am bao nhieu', 'how humid', 'humidity', 'humid']],
  ['co2', ['khong khi trong nha on khong', 'khong khi trong phong on khong', 'khong khi on khong', 'chat luong khong khi', 'khong khi', 'ngot ngat khong', 'ngot ngat', 'air quality', 'co2']],
  ['temp', ['nong hay lanh', 'lanh hay nong', 'bao nhieu do', 'may do', 'nhiet do', 'nong khong', 'lanh khong', 'nong', 'lanh', 'how hot', 'how warm', 'how cold', 'temperature', 'temp']],
];
const ALL = ['tat ca', 'het', 'moi', 'everything', 'all'];
const ON = ['turn on', 'switch on', 'bat', 'mo', 'on'];
const OFF = ['turn off', 'switch off', 'cat dien', 'ngat dien', 'tat', 'off'];
const LIST = ['danh sach thiet bi', 'nhung thiet bi nao', 'thiet bi nao', 'thiet bi', 'list devices', 'list the devices', 'devices'];
/** Multi-word fillers go first so "làm ơn" never reads as the English verb "on". */
export const FILLER_PHRASES = ['cho hoi', 'coi gium', 'coi giup', 'coi ho', 'xem gium', 'xem giup', 'lam on', 'ho minh', 'ho toi', 'ho cai', 'giup cai', 'giup minh', 'giup toi', 'giup em', 'cho minh', 'cho toi', 'cho em', 'can you', 'could you', 'bay gio', 'hien tai', 'the nao', 'what is', 'is it'];
export const FILLERS = new Set(
  'vega vegas oi hey hi ok please pls giup gium dum cho minh toi em anh nhe nha ne voi vay a ah hay xin di thoi luon ngay nao the la co dang duoc nhi cai chiec phong room what whats s it is in of an now right o trong cua bao nhieu gi lai'.split(' '),
);
export const SPLIT = / (?:va|roi(?! ta$| ta $)|sau do|xong|and|then) /;
/** "tắt nó đi", "bật cái đó lên": the device(s) just talked about (M9). Folded, so "nó" is "no". */
export const IT = ['thiet bi do', 'cai do', 'cai nay', 'chung no', 'chung', 'no', 'them', 'that', 'it'];
/** "phòng đó mấy độ": the room just talked about. */
const THAT_ROOM = ['phong do', 'phong nay', 'trong do', 'o do', 'that room', 'in there', 'there'];

class Clause {
  private s: string;
  constructor(text: string) {
    this.s = ` ${text} `;
  }
  /** Removes the first phrase of the list that occurs (lists are ordered longest first); returns it. */
  take(phrases: readonly string[]): string | null {
    for (const p of phrases) {
      const i = this.s.indexOf(` ${p} `);
      if (i >= 0) {
        // one space where the phrase was: "vị trí hiện tại của tôi" minus "hiện tại" must still read "vi tri cua toi"
        this.s = `${this.s.slice(0, i)} ${this.s.slice(i + p.length + 2)}`;
        return p;
      }
    }
    return null;
  }
  /** Removes the first match of `re` (which must match surrounding spaces); returns its groups. */
  takeRe(re: RegExp): RegExpExecArray | null {
    const m = re.exec(this.s);
    if (m) this.s = ` ${`${this.s.slice(0, m.index)} ${this.s.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim()} `;
    return m;
  }
  /** Every word left, filler included. */
  words(): string[] {
    return this.s.split(' ').filter(Boolean);
  }
  /** Words that are left and are not filler. */
  rest(): string[] {
    return this.s.split(' ').filter((w) => w && !FILLERS.has(w));
  }
}

const byLength = (a: string, b: string) => b.length - a.length;

export interface LocalOptions {
  /** Room used when a sensor question names none. */
  defaultRoom: string;
  /** The conversation (M9): devices and room just talked about, for "nó", "tắt luôn", "phòng đó". */
  recent?: { devices: string[]; room: string | null };
}

/**
 * A command to switch the air conditioner: its name, one on/off verb, maybe a room ("tắt điều hoà phòng ngủ") and nothing
 * else. Never a question about one ("nên mua điều hoà hãng nào"), and never a negation ("đừng tắt điều hoà"), which goes to
 * the LLM like any other. `text` is the clause as said: "phòng" is filler, so without it "phòng ngủ" would not be found.
 */
function acCommand(text: string, rooms: readonly string[]): boolean {
  const c = new Clause(text);
  while (c.take(FILLER_PHRASES)); // "làm ơn" is not the verb "on"
  if (c.take(AC_NAMES) === null) return false;
  const on = c.take(ON) !== null;
  if (on === (c.take(OFF) !== null)) return false;
  c.take(rooms);
  return c.rest().length === 0;
}

/**
 * "khỏi bật đèn" (no need), "tắt hết trừ ổ cắm" (except), "bật đèn đi, à thôi" (never mind), "huỷ" (cancel): anywhere in the
 * command they turn it around, so neither offline router acts on it and the LLM reads it. Not a bare "thôi": "ngủ thôi".
 */
const NEGATE = ['ngoai tru', 'ma thoi', 'a thoi', 'khoi', 'tru', 'chua lai', 'de lai', 'giu lai', 'huy', 'nham', 'no need', 'never mind', 'nevermind', 'cancel', 'except', 'excluding', 'besides', 'apart from', 'other than'];
/** Folded text with a negation; "but" only where it means except ("everything off but the plug"). */
export function negated(text: string, allow: readonly string[] = []): boolean {
  const f = ` ${fold(text)} `.replace(/ khoi dong /g, ' '); // "khởi động" (start) folds like "khỏi"
  return NEGATE.some((w) => !allow.includes(w) && f.includes(` ${w} `)) || / (?:all|everything) (?:.* )?but /.test(f);
}
/** What "huỷ" or "cancel" asks for, so these still route: "huỷ nhắc 3", "huỷ tập trung". */
const CANCELS = new Set(['cancel_reminder', 'focus_stop']);

/**
 * "is the light on", "the light is on", "đèn nào (đang) bật", "điều hoà có bật": a question whether a thing is on, never an
 * order to switch it. Checked on the folded clause before its filler goes ("is", "có", "đang", "nào" are filler there).
 * "bật đèn lên nào" stays an order: there "nào" comes after the verb.
 */
const ASKS = new RegExp(
  [
    ' (?:dang|co) (?:bat|tat|mo) ',
    ' nao (?:dang |co )?(?:bat|tat|mo) ',
    ' (?:is|are|was|were) (?:the|it|my|all|any|everything) ',
    ' (?:is|are|was|were) (?:still )?(?:turned |switched )?(?:on|off) ',
    '^ (?:do|does|did) ',
    ' (?:what|which) ',
  ].join('|'),
);
/**
 * A trailing "à" or "hả" asks ("đèn bật à", "điều hoà bật rồi hả"), also before "và" ("điều hoà bật à và đèn"). Read on the
 * text as written: the polite "ạ" folds to the same "a", and "bật đèn ạ" is an order.
 */
const ENDS_ASKING = /\S\s+(?:à|hả)\s*$/u;
export const asks = (folded: string, text = '') =>
  ASKS.test(` ${folded} `) || text.normalize('NFC').toLowerCase().split(/[,;.!?\n]+|\s(?:và|and)\s/u).some((p) => ENDS_ASKING.test(p));

/** "đun nước", "bật ấm", and "đu nước" as Whisper heard it on 2026-12-24: folded, longest first. */
const KETTLE_ON = ['bat am sieu toc', 'bat am dun nuoc', 'bat binh dun nuoc', 'turn on the kettle', 'bat am dien', 'bat am nuoc', 'boil some water', 'dun nuoc soi', 'dun am nuoc', 'dun soi nuoc', 'boil water', 'dun nuoc', 'du nuoc', 'bat am'];
/** The whole sentence asks to boil water now; "đừng đun nước", "đun nước lúc 7 giờ" and "bật âm" (sound) do not. */
export function isKettleCommand(text: string): boolean {
  if (negated(text) || asks(fold(text), text) || asksBack(text) || /âm|đủ/iu.test(text.normalize('NFC'))) return false;
  const c = new Clause(fold(dropOpener(text)));
  while (c.take(FILLER_PHRASES));
  return c.take(KETTLE_ON) !== null && !QUESTION.test(` ${fold(text)} `) && c.words().every((w) => POLITE.has(w));
}
/** Plugs whose name, alias or id says kettle. */
export const kettles = (reg: Registry) => reg.switches().filter((d) => [d.name ?? '', d.id, ...d.aliases].some((n) => /^ am $| (?:(?:am|binh) (?:dun|dien|nuoc|sieu toc)|dun nuoc|kettle) /.test(` ${fold(n)} `)));

/** Things in a house that a voice assistant is asked to switch, open or close. The AI took the nearest device instead ("tắt bếp từ" → the plug). */
const HOUSE = /^\s*(?:(?:vegas?|ơi|em|à|ờ|này|hãy|làm ơn|giúp|hộ|giùm|tôi|anh|mình)[\s,]+)*(bật|tắt|mở|đóng|kéo|khởi động)\s+(?:(?:cái|chiếc|giúp|hộ|giùm|cho|tôi|anh|mình|hết|mấy)\s+)*(máy (?:giặt|sấy|rửa (?:bát|chén)|hút (?:bụi|mùi|ẩm)|lọc (?:không khí|nước)|bơm|chiếu|pha cà phê|phát điện|nước nóng|tạo ẩm|in)|robot(?: hút bụi)?|tivi|ti vi|tv|quạt(?: trần| cây| bàn)?|bếp (?:từ|ga|gas|điện)|lò (?:vi sóng|nướng)|nồi (?:cơm(?: điện)?|chiên(?: không dầu)?)|bình nóng lạnh|tủ lạnh|rèm|cửa sổ|cửa cuốn|cổng)(?!\p{L})(.*)$/iu;
/** An order to one of those with none like it in the home: what it is called, and the verb. A question, or a second order after it, is the AI's. */
export function missingThing(text: string, reg: Registry): { verb: string; thing: string } | null {
  const m = HOUSE.exec(text.normalize('NFC'));
  if (!m || asks(fold(text), text) || asksBack(text) || negated(text)) return null;
  const [thing, rest] = [m[2]!.toLowerCase(), m[3]!];
  if (/(?<!\p{L})(?:và|rồi|chưa|không|gì|nào|sao|khi|lúc|nếu|\d+)(?!\p{L})|,/iu.test(rest)) return null;
  // a window of the screen
  if (thing === 'cửa sổ' && /(?<!\p{L})(?:mới|này|đó|kia|chrome|trình duyệt|máy|app|ứng dụng|chương trình|file|tab|đang)(?!\p{L})/iu.test(rest)) return null;
  const words = fold(thing).split(' ');
  const known = reg.all().some((d) => [d.id, d.name ?? '', ...d.aliases].some((n) => words.every((w) => ` ${fold(n)} `.includes(` ${w} `)) || (fold(n) !== '' && ` ${fold(thing)} `.includes(` ${fold(n)} `))));
  return known || (words[0] === 'quat' && acs(reg).length) ? null : { verb: m[1]!.toLowerCase(), thing };
}

/** "quên tắt đèn phòng khách rồi, tắt hộ tôi": the first half names the thing, the second is the order. */
const FORGOT = /^\s*(?:(?:tôi|anh|mình)\s+)?(?:lại\s+)?quên\s+(?:mất\s+)?(?:chưa\s+)?(?:bật|tắt|mở|đóng)\s+([^,.]+?)(?:\s+(?:mất\s+)?rồi[\s,.]+|\s*[,.]\s*)(?:em\s+)?(bật|tắt|mở|đóng)(?:\s+(?:giúp|hộ|giùm|dùm|nó|đi|luôn|với|nhé|cho|tôi|anh|mình|em|cái))*[\s.!]*$/iu;
/** Other words for the same things: "ổ điện bếp", "phích cắm", "bóng đèn"; "ổ" alone, but not "ổ C", "ổ cứng", "ổ bánh mì". */
const plainOrder = (text: string) => {
  const t = text
    .normalize('NFC')
    .replace(FORGOT, '$2 $1')
    .replace(/(?<!\p{L})nguồn (?=ổ )/giu, '')
    .replace(/(?<!\p{L})ổ cắm điện(?!\p{L})/giu, 'ổ cắm')
    .replace(/(?<!\p{L})(?:ổ điện|ổ ghim|lỗ cắm|phích (?:cắm|ghim|điện)|(?:phích|ổ)(?= (?:bếp|trong|ở|dưới|phòng|ngoài|nhà)(?!\p{L})))/giu, 'ổ cắm')
    .replace(/(?<!\p{L})(đèn|quạt|ổ cắm) khách(?!\p{L}| sạn)/giu, '$1 phòng khách')
    .replace(/(?<=(?:ổ cắm|đèn|quạt) )(?:ở|trong|dưới) (?:phòng )?(?=bếp(?!\p{L}))/giu, '')
    .replace(/(?<!\p{L})(?:bóng đèn|đèn điện)(?!\p{L})/giu, 'đèn')
    .replace(/(?<!\p{L})ngoài (?=phòng\s)/giu, '')
    .replace(/(?<=(?:bật|mở)\s.*(?:đèn|ổ cắm|quạt).*)\s+lên(?=\s*(?:(?:hộ|giúp|giùm|đi|nhé|cái|cho|em|tôi)(?!\p{L})|[.!]|$))/iu, '');
  // a length for Focus: "nửa tiếng", "1 tiếng rưỡi"
  return /tập trung|pomodoro/iu.test(t)
    ? t.replace(/(?<!\p{L})nửa (?:tiếng|giờ)/iu, '30 phút').replace(/(?<!\p{L})(\d|một|hai) tiếng (rưỡi|\d{1,2} phút)/iu, (_, h: string, m: string) => `${({ một: 1, hai: 2 }[h.toLowerCase()] ?? Number(h)) * 60 + (/^\d/.test(m) ? Number.parseInt(m, 10) : 30)} phút`)
    : t;
};

const ON_WORD = '(?:sang|bat|tat|mo|chay)';
const STATE = new RegExp(`^(.+?)(?: (?:con|dang|co|da|het|duoc))* ${ON_WORD}(?: (?:hay|hoac)(?: la)?(?: (?:dang|con|da))* (?:${ON_WORD}|khong|chua))?(?: het)?(?: (?:khong|ko|chua|a|ha|roi|nhi|vay|the|em|dung|phai))*$`);
/** "tôi (đã) tắt đèn phòng khách chưa". */
const DID = /^(?:(?:toi|anh|minh|em|sep|nha) )?(?:da |co )?(?:bat|tat|mo) (.+?) (?:chua|roi a|roi ha)(?: (?:nhi|vay|the|a|em))*$/;
const ANY_ON = /^(?:(?:con|co|nhung|nha|trong) )*(den|o cam|quat|thiet bi|cai) (?:nao|gi)(?: (?:con|dang|co|van|chua))* (sang|bat|mo|chay|tat)(?: (?:khong|ko|nhi|vay|the|a|em|nua|khong nhi))*$/;
/** The same question in other words: "ổ cắm bếp có điện không", "phòng khách có đang bật đèn không", "tôi có quên tắt đèn không", "đèn nào chưa tắt" → "… đang bật không". */
const plainState = (t: string): string => {
  const thing = '(?:đèn|quạt|ổ cắm)';
  const of = (re: string) => new RegExp(re, 'iu').exec(t.replace(/[\s?.!]+$/, ''));
  const tail = String.raw`(?:\s+(?:không|ko|chưa|à|hả|nhỉ|vậy|thế|em|rồi|ạ))*$`;
  let m = of(String.raw`^(?:(?:tôi|anh|mình|em|nhà|còn|có|vẫn)\s+)*(?:quên\s+)?(?:chưa\s+)?(?:tắt\s+)?(?:cái\s+)?(${thing})\s+(?:nào|gì)\s+(?:(?:còn|vẫn|bị|có)\s+)*(?:chưa|quên)\s+tắt${tail}`) ?? of(String.raw`^(?:(?:tôi|anh|mình|em|còn|có)\s+)*quên\s+(?:chưa\s+)?(?:tắt\s+)?(?:cái\s+)?(${thing})\s+nào${tail}`) ?? of(String.raw`^(?:(?:đã|em|tôi|anh)\s+)*tắt\s+(?:hết|tất cả)(?:\s+(?:các|cả))?\s+(${thing})\s+chưa${tail}`);
  if (m) return `còn ${m[1]!.toLowerCase()} nào bật không`;
  m = of(String.raw`^(?:(?:tôi|anh|mình|em|hình như)\s+)*(?:có\s+)?quên\s+(?:chưa\s+)?tắt\s+(${thing}(?:\s+\p{L}+){0,4}?)\s+(?:không|ko|à|hả|chưa)${tail}`);
  if (m) return `${m[1]} đang bật không`;
  m = of(String.raw`^(ổ cắm(?:\s+\p{L}+){0,3}?)\s+(?:(?:có|còn|đang)\s+)+(?:(?:được\s+)?cấp\s+)?điện${tail}`);
  if (m) return `${m[1]} đang bật không`;
  m = of(String.raw`^(?:trong\s+|ngoài\s+|ở\s+)?((?:phòng\s+\p{L}+|bếp|nhà bếp|ngoài sân|sân|ban công)(?:\s+\p{L}+)?)\s+(?:(?:có|còn|đang|đã)\s+)+(?:bật|sáng|mở)\s+(${thing})${tail}`);
  if (m) return `${m[2]} ${m[1]} đang bật không`;
  m = of(String.raw`^(${thing}(?:\s+\p{L}+){1,3}?)\s+(?:(?:giờ|đang|bây giờ|hiện)\s+)*(?:thế nào|ra sao|sao rồi)${tail}`);
  return m ? `${m[1]} đang bật không` : t;
};
const LOOK = /^\s*(?:(?:em|vegas?|hãy)\s+)?(?:xem|coi|kiểm tra|ngó|nhìn)\s+(?:(?:giúp|hộ|giùm|thử|lại|cho)\s+(?:(?:tôi|anh|mình)\s+)?)*(?:xem\s+)?/iu;
/** "ổ cắm bếp tắt chưa", "đèn phòng khách bật hay tắt", "còn đèn nào sáng không": what the home last reported, no AI. Null: another question, or nothing named. */
export function switchState(text: string, reg: Registry): string | null {
  const t = plainState(plainOrder(dropOpener(text)).replace(LOOK, '').trim());
  const f = fold(t);
  const asked = /(?<!\p{L})(?:không|ko|chưa|à|hả|nhỉ|vậy|thế|em)\s*[?.!]*$|\?\s*$|(?<!\p{L})hay (?:(?:là|đang|đã) )*(?:bật|tắt|sáng|không|chưa)/iu.test(t);
  const all = /^(?:trong )?nha(?: (?:minh|ta))?(?: (?:dang|co|van|con))+(?: (?:cai|thiet bi))?(?: (?:gi|nao))?(?: (?:con|dang))* (?:bat|sang|mo|chay)(?: (?:gi|nao|cai gi|thiet bi nao))?(?: (?:khong|nhi|vay|the))*$/.test(f);
  if (!asked || negated(f)) return null;
  const any = ANY_ON.exec(all ? 'thiet bi nao bat' : f);
  if (any) {
    const kind = /den|quat|o cam/.test(any[1]!) ? any[1]! : '';
    const on = reg.switches().filter((d) => d.online && d.on === (any[2] !== 'tat') && [...wordsOf(d)].join(' ').includes(kind.replace('o cam', 'cam')));
    return on.length ? `${cap(on.map((d) => label(d, 'vi')).join(', '))} ${any[2] === 'tat' ? 'đang tắt' : 'đang bật'} ạ.` : `Không có ${{ den: 'đèn', quat: 'quạt', 'o cam': 'ổ cắm' }[kind] ?? 'thiết bị'} nào ${any[2] === 'tat' ? 'đang tắt' : 'đang bật'} ạ.`;
  }
  const thing = (DID.exec(f) ?? STATE.exec(f))?.[1] ?? '';
  const words = thing.split(' ').filter((w) => w && !FILLERS.has(w));
  if (!words.length || words.some((w) => /^(?:ai|sao|lam|neu|khi)$/.test(w))) return null;
  const found = reg.switches().filter((d) => words.every((w) => wordsOf(d).has(w)));
  if (found.length) return found.map((d) => `${cap(label(d, 'vi'))} ${!d.online || d.on === undefined ? 'đang mất kết nối nên em không biết' : d.on ? 'đang bật' : 'đang tắt'}`).join(', ') + ' ạ.';
  const at = ` ${f} `.indexOf(` ${thing} `);
  return /^(?:cai )?(?:den|o cam|quat)(?: |$)/.test(thing) ? `Nhà chưa có ${t.toLowerCase().split(/\s+/).slice(f.slice(0, at).split(' ').filter(Boolean).length).slice(0, thing.split(' ').length).join(' ')} nào nối với em ạ.` : null;
}

const HOME_THING = '(?:đèn|ổ cắm|quạt|điều hoà|điều hòa|máy lạnh|thiết bị|tất cả|hết)';
const ORDER = new RegExp(String.raw`(?<!\p{L})(bật|tắt|mở|đóng)(?!\p{L})[^,]*?(?<!\p{L})${HOME_THING}(?!\p{L})`, 'iu');
const NOT_YET = String.raw`(?:đừng|không cần|chưa cần|khỏi|khoan|đừng có|không được|chớ)`;
const WAIT = /^(?:(?:à|ừ|ờ|em|vegas?)[\s,]+)*(?:khoan|từ từ|chờ|đợi|gượm)(?:\s+(?:đã|chút|tí|xíu|một|lát|tôi|anh|mình|em|nào|thôi|khoan|từ từ|chờ))*[\s.!]*$/iu;
/** "đừng bật đèn", "khoan đã": agreed to. "10 phút nữa tắt đèn", "trời tối thì bật đèn": said plainly that only "now" is possible. Null: an order for now, or not about a device. */
export function notNow(text: string): string | null {
  const t = plainOrder(dropOpener(text)).trim();
  if (WAIT.test(t)) return 'Vâng, em đợi ạ.';
  if (/^(?:(?:thôi|em|vegas?|cứ)[\s,]+)*(?:(?:để|giữ)\s+(?:nguyên|yên)(?!\p{L})|(?<=cứ\s)(?:để|giữ)\s)(?=.*(?<!\p{L})(?:đèn|quạt|ổ cắm|điều ho[àa]|điều hòa|máy lạnh|nhiệt độ)(?!\p{L}))(?!.*(?<!\p{L})(?:tắt|bật|mở|đóng|tăng|giảm|gì|không|chưa|sao|khi|rồi)(?!\p{L}))[^,;?]*$/iu.test(t)) return 'Vâng, em để nguyên ạ.';
  const m = ORDER.exec(t);
  // "bật đèn đi, à mà thôi": taken back at its end; "tắt đèn thôi" is still an order
  if (m && /(?:(?:^|[\s,])(?:à|ờ|ấy)\s+(?:mà\s+)?(?:thôi|khỏi|khoan|đừng)|[\s,]thôi\s+(?:khỏi|không|đừng)|,\s*(?:mà\s+)?(?:thôi|khỏi|không cần|đừng))(?:\s+(?:khỏi|cần|nữa|đi|nhé|em|bật|tắt|mở|không|thôi|vậy|ạ|đã))*[\s.!]*$/iu.test(t)) return `Vâng, em không ${m[1]!.toLowerCase()} ạ.`;
  if (!m || /\?|(?<!\p{L})(?:sao|gì|chưa|không|à|hả|ai|nhắc|kể|vì|bị)\s*[.!?]*(?:$|\s)/iu.test(t.replace(new RegExp(NOT_YET, 'giu'), ''))) return null;
  const verb = m[1]!.toLowerCase();
  // one refusal and nothing after it: "đừng bật đèn, tắt quạt đi" has an order in it
  if (new RegExp(String.raw`^(?:(?:em|vegas?|thôi|à|ừ|này)[\s,]+)*${NOT_YET}\s+(?:có\s+|phải\s+|vội\s+)*${verb}(?!\p{L})`, 'iu').test(t)) return /[,;]|(?<!\p{L})(?:mà|rồi|và|nhưng)(?!\p{L})/iu.test(t) ? null : `Vâng, em không ${verb} ạ.`;
  // a condition: before the order with "thì" or a comma ("trời tối thì bật đèn", "trên 30 độ thì bật quạt"), or after it ("tắt đèn khi tôi ngủ")
  const [before, after] = [t.slice(0, m.index), t.slice(m.index)];
  const CLAUSE = /(?<!\p{L})(?:nếu|hễ|khi nào|khi|lúc nào|bao giờ)(?!\p{L})/iu;
  const only = `Em chưa biết đợi điều kiện để ${verb} được ạ, em chỉ ${verb} ngay lúc sếp nói.`;
  if (/(?<!\p{L})nên(?!\p{L})/iu.test(t)) return null;
  if ((CLAUSE.test(before) && /(?:thì|,)\s*(?:(?:em|hãy|nhớ|giúp|hộ)\s+)*$/iu.test(before)) || CLAUSE.test(after)) return only;
  if (/thì\s*(?:(?:em|hãy|nhớ|giúp|hộ)\s+)*$/iu.test(before) && !/^(?:(?:ừ|à|ờ|vậy|thế|em|giờ|bây giờ|thôi|rồi|thì|xong)[\s,]*)+$/iu.test(before) && !/(?<!\p{L})(?:phút|tiếng|giờ|nữa)(?!\p{L})/iu.test(before)) return only;
  if (/(?<!\p{L})(?:(?:\d+|một|nửa|vài|mấy)\s*(?:phút|tiếng|giờ|h)|(?:lát|chút|tí|lúc) nữa|(?:sáng|trưa|chiều|tối|đêm) (?:nay|mai)|nửa đêm|ngày mai|mai)(?!\p{L})/iu.test(t)) return `Em chưa hẹn giờ ${verb} thiết bị được ạ. Sếp muốn thì em nhắc sếp lúc đó.`;
  return null;
}

const NOT_THERE = new RegExp(String.raw`^\s*(?:(?:em|vegas?|hãy|làm ơn|giúp|hộ|tôi|anh|mình)[\s,]+)*(?:bật|tắt|mở)\s+(?:(?:cái|chiếc|giúp|hộ|cho|tôi|anh|mình|hết|mấy|các)\s+)*((?:đèn|ổ cắm|quạt)(?:\s+(?:ở|trong|ngoài|của))?\s+[\p{L}]+(?:\s+[\p{L}]+){0,4}?)(?:\s+(?:đi|nhé|giúp|hộ|giùm|với|cho|tôi|anh|mình|em|cái|luôn|lên|nào|ạ))*[\s.!]*$`, 'iu');
const PLACE = /(?<!\p{L})(?:phòng|bếp|ban công|sân|cổng|gara|hành lang|cầu thang|toilet|nhà|tầng|bàn|ngủ|trần|hiên|vườn|tủ|gác|kho|tắm|học)(?!\p{L})/iu;
/** "bật đèn phòng tắm" with no such light: asked last, when no device came near what was heard. */
export function notThere(text: string, reg: Registry): string | null {
  const t = plainOrder(dropOpener(text));
  const thing = NOT_THERE.exec(t)?.[1]?.trim().toLowerCase();
  if (!thing || !PLACE.test(thing) || negated(t) || asks(fold(t), t) || /(?<!\p{L})(?:và|rồi|không|chưa|gì|nào|sao|khi|nếu)(?!\p{L})/iu.test(thing)) return null;
  const words = fold(thing).split(' ').filter((w) => !FILLERS.has(w) && w !== 'ngoai');
  return reg.switches().some((d) => words.every((w) => wordsOf(d).has(w))) ? null : `Nhà chưa có ${thing} nào nối với em ạ.`;
}

const ALL_BUT = new RegExp(String.raw`^\s*(?:(?:em|vegas?|hãy|làm ơn|giúp|hộ|tôi|anh|mình)[\s,]+)*(tắt|bật)\s+(?:(?:giúp|hộ|cho)\s+(?:(?:tôi|anh|mình)\s+)?)?(?:hết|tất cả|toàn bộ|mọi|sạch)(?:\s+(?:cả|các|mọi|những))*(?:\s+(đèn|thiết bị|thứ|đồ|đồ điện))?(?:\s+(?:trong nhà|đi|giúp|hộ|tôi|em))*[\s,]*(?:(?:nhưng|mà)\s+)?(?:trừ|ngoại trừ|ngoài trừ|không tính|chừa|để lại|giữ lại|đừng tắt|(?:để|giữ)(?=\s+(?:lại|mỗi|riêng|cái|đèn|ổ|quạt|điều|máy|phòng|bếp)(?!\p{L})))(?:\s+(?:lại|mỗi|riêng|ra|cái))*\s+(.+?)(?:\s+(?:ra|lại|nhé|đi|giúp|hộ|tôi|em|thôi|ạ|sáng|bật|nha))*[\s.!]*$`, 'iu');
/** "tắt hết đèn trừ đèn phòng khách": every other one. `keep` names nothing here: said so, nothing switched. Null: no such order. */
export function allBut(text: string, reg: Registry): { calls: ToolCall[] } | { answer: string } | null {
  const m = ALL_BUT.exec(plainOrder(dropOpener(text)));
  if (!m) return null;
  const on = m[1]!.toLowerCase() === 'bật';
  const names = m[3]!.split(/\s*,\s*|\s+(?:và|với)\s+/u);
  const pool = reg.switches().filter((d) => m[2]?.toLowerCase() !== 'đèn' || wordsOf(d).has('den'));
  const kept = names.map((n) => {
    const words = fold(n).split(' ').filter((w) => w && !FILLERS.has(w));
    return words.length ? [...reg.switches(), ...acs(reg)].filter((d) => words.every((w) => wordsOf(d).has(w))) : [];
  });
  const lost = kept.findIndex((k) => !k.length);
  if (lost >= 0) return { answer: `Em không biết "${names[lost]}" là cái nào nên em chưa ${on ? 'bật' : 'tắt'} gì ạ. Sếp nói lại tên cần chừa nhé.` };
  const keep = new Set(kept.flat().map((d) => d.key));
  const calls: ToolCall[] = pool.filter((d) => !keep.has(d.key)).map((d) => ({ name: 'set_device', args: { device: d.key, on } }));
  if (!on && m[2]?.toLowerCase() !== 'đèn') for (const d of acs(reg)) if (!keep.has(d.key)) calls.push({ name: 'set_ac', args: { device: d.key, power: false } });
  return calls.length ? { calls } : { answer: `Ngoài ${names.join(', ')} thì không còn gì để ${on ? 'bật' : 'tắt'} ạ.` };
}

const NIGHT = /^(?:(?:(?:chuc |thoi )?(?:em |vegas |ca nha |moi nguoi )?ngu ngon)|(?:(?:thoi|gio|bay gio) )*(?:anh|toi|minh|sep)? ?(?:di ngu(?: (?:day|thoi|truoc))+|ngu(?: (?:day|thoi|truoc))+))(?: (?:nhe|nha|em|vegas|a|oi|day))*$/;
const BEFORE_NIGHT = /^(?:(?:thoi|muon|khuya|tre|met|buon ngu|qua|roi|lam|gio|em|oi|vegas|a|uh|ok|the|nhe|nha|nay|hom|toi|anh|minh|cam on|xong|viec|het) ?)*$/;
/** "muộn rồi, chúc em ngủ ngon nhé": good night with only small words before it, so the sleep scene as for "chúc ngủ ngon". */
export const goodNight = (text: string): boolean => {
  const parts = text.normalize('NFC').split(/[,.!\n]+/).map((p) => fold(p)).filter(Boolean);
  return /(?<!\p{L})ngủ(?!\p{L})/iu.test(text.normalize('NFC')) && !text.includes('?') && parts.some((p) => NIGHT.test(p)) && parts.every((p) => NIGHT.test(p) || BEFORE_NIGHT.test(p));
};

const DOOR_ASK = /^(?:(?:em|xem|kiểm tra|coi)\s+(?:(?:giúp|hộ|giùm)\s+(?:(?:tôi|anh|mình)\s+)?)?)*(?:cái\s+)?((?:cửa(?! (?:hàng|tiệm|hiệu|khẩu|ải|quán|trường))|cổng(?! (?:trường|chùa|công ty|làng|usb|mạng|hdmi|sạc|kết nối|thông tin)))(?:\s+(?!(?:đã|có|đang|còn|khoá|khóa|đóng|mở|khép|chốt|được)(?!\p{L}))\p{L}+){0,3})\s+(?:(?:đã|có|đang|còn|được)\s+)*(?:khoá|khóa|đóng|mở|khép|chốt)(?:\s+(?:hay\s+(?:chưa|không|đóng|mở)|chưa|không|rồi|à|hả|kỹ|lại|em|nhỉ|vậy|thế|ạ))+[\s?.!]*$/iu;
/** "cửa sổ đóng chưa": a door or gate with no sensor; null for one the lock reports. */
export function doorUnknown(text: string, reg: Registry): string | null {
  const name = DOOR_ASK.exec(dropOpener(text).normalize('NFC').trim())?.[1]?.toLowerCase();
  if (!name) return null;
  const words = fold(name).split(' ').filter((w) => w !== 'cua' && !FILLERS.has(w));
  const known = doors(reg).filter((d) => words.every((w) => wordsOf(d).has(w)));
  return known.length ? null : `${cap(name)} chưa có cảm biến nối với em nên em không biết ạ.`;
}

const PAST_DAY = /(?:^| )(hom qua|toi qua|dem qua|chieu qua|trua qua|sang qua|hom nay|sang nay|trua nay|chieu nay|toi nay)(?= |$)/;
const WHO = /^(?:(?:luc nay|hoi nay|vua nay|khi nay|toi qua|dem qua|vua roi) )?(?:ai|dua nao|nguoi nao) (?:da |vua |moi |lai )*(bat|tat|mo) (.+?)(?: (?:the|vay|a|ha|do|roi|luc nay|hoi nay|nhi|em))*$/;
const WHEN_ON = /^(.+?) (?:duoc |da |vua )*(bat|tat|mo)(?: (?:tu|vao))? (?:luc nao|khi nao|luc may gio|may gio|bao gio)(?: (?:the|vay|a|ha|nhi|em))*$/;
/** "ai bật đèn vậy", "đèn phòng khách tắt lúc nào": the device and which way; null for another question. */
export function switchedAsk(text: string, reg: Registry): { devices: Device[]; on: boolean; day?: 'hôm qua' | 'hôm nay' } | null {
  const said = fold(plainOrder(dropOpener(text)));
  const past = PAST_DAY.exec(said);
  const f = said.replace(PAST_DAY, ' ').replace(/ +/g, ' ').trim();
  const who = WHO.exec(f);
  const m = who ?? WHEN_ON.exec(f);
  if (!m) return null;
  const [verb, thing] = who ? [m[1]!, m[2]!] : [m[2]!, m[1]!];
  const words = thing.split(' ').filter((w) => !FILLERS.has(w));
  const devices = words.length ? reg.switches().filter((d) => words.every((w) => wordsOf(d).has(w))) : [];
  return devices.length ? { devices, on: verb !== 'tat', ...(past && { day: past[1]!.endsWith('qua') ? 'hôm qua' : 'hôm nay' }) } : null;
}

/** Things whose heat is not a room's: "điện thoại nóng không" must not be answered with the bedroom. */
const HOT_THING = /(?<!\p{L})(?:cây|máy|điều ho[àa]|điều hòa|laptop|pc|cpu|gpu|card|chip|pi|router|modem|điện thoại|pin|ổ cứng|ổ cắm|tủ|nước|lò|nồi|bình|trán|người|sốt|xe|đèn|loa|sạc|phim|truyện|game|tin|trend|khoá học|khóa học|cảm lạnh|cảm cúm)(?!\p{L})/iu;
export const ofAThing = (text: string): boolean => HOT_THING.test(text.normalize('NFC'));

const NAMELESS = new Set([...FILLERS, ...'lai het ca tat moi thu len xuong nua do nay kia no ho dien sang anh toi dum lap tuc them bot may thiet bi 1 2'.split(' ')]);
/** "phòng tắm mấy độ": a place asked its air that no sensor's room is called; null when the room in `rooms` was meant. */
const PLACE_ASKED = /(?<!\p{L})(phòng(?:\s+(?!(?:tôi|mình|anh|em|này|đó|đây|mấy|bao|có|đang|giờ|hiện|bây|bên|trong|nóng|oi|bức|lạnh|ẩm|mát|ấm|khô|hơi|bị|còn|là|thế|hôm|nay|không|ko|sao|thì|nào|ra|ngộp|bí|ngột|nhiệt|độ|chất|co2|ổn|tốt|của (?:tôi|mình|anh|em))(?!\p{L}))\p{L}+){1,3}|gác(?:\s+(?:xép|lửng))?|tầng\s+(?:\d+|trệt|thượng|hầm|một|hai|ba|trên|dưới)|sân(?:\s+(?:thượng|trước|sau))?|hiên(?:\s+nhà)?|gara|nhà\s+(?:kho|xe|vệ sinh|tắm|bếp)|hành lang|cầu thang)(?!\p{L})/iu;
export function placeUnknown(text: string, rooms: string[], reg: Registry): string | null {
  const said = PLACE_ASKED.exec(text.normalize('NFC'))?.[1];
  if (!said) return null;
  const words = fold(said).split(' ').filter((w) => w !== 'phong' && w !== 'nha');
  const own = new Set(rooms.flatMap((r) => fold(`${r} ${roomLabel(reg, r, 'vi')}`).split(' ')));
  return words.some((w) => own.has(w)) ? null : `${cap(said.toLowerCase())} chưa có cảm biến nối với em nên em không biết ạ.`;
}
const wordsOf = (d: Device) => new Set([d.id, d.room, d.name ?? '', d.roomName ?? '', label(d, 'vi'), ...d.aliases].flatMap((n) => fold(n).split(' ')));
/** The owner's order names something that is not `d`: "bật máy chiếu", and the AI chose the plug. No name at all ("bật lên đi", "tối quá") is fine. */
export function notNamed(said: string, d: Device): boolean {
  const m = / (?:bat|tat|mo|dong|turn on|turn off|switch on|switch off) (.+)$/.exec(` ${fold(said)}`);
  const named = (m?.[1] ?? '').split(' ').filter((w) => w && !NAMELESS.has(w));
  if (!named.length) return false;
  const own = wordsOf(d);
  // "đèn phòng ngủ", and the AI chose the living room's: the right kind of thing in a room nobody named
  const rooms = [...(m?.[1] ?? '').matchAll(/(?:^| )phong (khach|ngu|tam|bep|an|hoc|lam viec|tho)(?= |$)/g)].map((r) => r[1]!.split(' '));
  if (rooms.length && !rooms.some((r) => r.every((w) => own.has(w)))) return true;
  return !named.some((w) => own.has(w));
}

const PC_THING = /(?<!\p{L})(?:máy|pc|laptop|màn hình|ổ|app|ứng dụng|phần mềm|chương trình|cửa sổ|file|tệp|thư mục|tab|trang|web|chrome|word|excel|code|game|ram|cpu|pin|dung lượng|đang (?:mở|xem|làm|chạy|đọc|gõ|viết)|đọc|dịch|tóm tắt|giải thích|này|kia|đoạn|bài|ảnh|hình|nút|bấm|lỗi|link|video|chỗ|computer|screen|window|disk|drive|memory|battery|page|this|here|open|running)(?!\p{L})/iu;
/** Whether a look at the PC can have anything to do with `text`; typed without accents nobody can tell, so yes. */
export const mayBePc = (text: string): boolean => PC_THING.test(text.normalize('NFC')) || fold(text) === text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Returns the tool calls for `text`, or null when the local router does not fully understand it. */
export function routeLocal(text: string, reg: Registry, opts: LocalOptions): ToolCall[] | null {
  text = plainOrder(text);
  const ask = screenRead(text) ?? screenQuestion(text);
  if (ask) return [ask];
  if (OPEN_AI.test(fold(dropOpener(text)).trim())) return [{ name: 'open', args: { start: OLLAMA } }];
  if (isKettleCommand(text)) {
    const k = kettles(reg);
    if (k.length === 1) return [{ name: 'set_device', args: { device: k[0]!.key, on: true } }]; // several: the AI asks which
  }
  const calls = route(text, reg, opts);
  if (!calls) return null;
  // a cancel says "huỷ"/"cancel" itself; any other negation ("huỷ nhắc 3, à thôi") still leaves it to the LLM
  const cancels = calls.every((c) => CANCELS.has(c.name));
  return negated(text, cancels ? ['huy', 'cancel'] : []) || (asksBack(text) && acting(calls)) ? null : calls;
}

/** "lights off", "turn on the lamps" (finding 64): an English device word also in the plural; several devices keep the all/ambiguity rules. */
export const withPlurals = (phrases: string[]) => phrases.flatMap((p) => (/(?:^| )(?:light|lamp|plug|socket|fan)$/.test(p) ? [p, `${p}s`] : [p]));

function route(text: string, reg: Registry, opts: LocalOptions): ToolCall[] | null {
  const switches = reg.switches();
  // phrase → device keys (switches); phrase → room (room names, ids, aliases of non-switch devices)
  const devicePhrases = new Map<string, string[]>();
  const roomPhrases = new Map<string, string>();
  for (const d of reg.all()) {
    for (const n of [fold(d.room), d.roomName ? fold(d.roomName) : '']) if (n) roomPhrases.set(n, d.room);
    if (d.on === undefined && d.power === undefined) for (const a of d.aliases) roomPhrases.set(fold(a), d.room);
  }
  for (const d of switches) {
    // ids may hold _ or - (contract ID_PATTERN); the command text is folded, which makes them spaces
    for (const p of new Set(withPlurals([...d.aliases.map(fold), fold(d.id), `${fold(d.roomName ?? d.room)} ${fold(d.id)}`]))) {
      if (p) devicePhrases.set(p, [...(devicePhrases.get(p) ?? []), d.key]);
    }
  }
  const airs = acs(reg);
  const acPhrases = new Map<string, string | undefined>(airs.length ? AC_NAMES.map((n) => [n, undefined]) : []);
  for (const d of airs) for (const a of d.aliases) acPhrases.set(fold(a), d.key);
  const acKeys = [...acPhrases.keys()].sort(byLength);
  const deviceKeys = [...devicePhrases.keys()].sort(byLength);
  const roomKeys = [...roomPhrases.keys()].sort(byLength);

  const play = routePlay(text) ?? routeMisheardPlay(text, reg);
  if (play) return play;
  const appKeys = [...APP_PHRASES.keys()].sort(byLength);
  // "Notepad++", "AT&T": folding drops the + and &, which would make them an app of the list; a name like that is never
  // one of PC_APPS, so it goes to pc-agent by its exact name (routeStart) instead
  const exactName = /[\p{L}\p{N}][+&]|[+&][\p{L}\p{N}]/u.test(text);
  const siteKeys = [...SITE_PHRASES.keys()].sort(byLength);

  const clauses = dropOpener(text)
    .split(/[,;.!?\n]+/)
    .flatMap((part) => fold(part).split(SPLIT))
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length === 0) return null;

  const calls: ToolCall[] = [];
  let lastOn: boolean | null = null; // "bật đèn và ổ cắm": the second clause borrows the verb
  let noAc = false;
  for (const raw of clauses) {
    const start = calls.length;
    const c = new Clause(raw);
    while (c.take(FILLER_PHRASES));
    let understood = false;
    let info = false; // only read something: trailing question words may go

    // where the admin page is (brief 0037), before devices: "mở admin" is not a device called "admin"
    if (c.take(ADMIN)) {
      c.take(HOW);
      calls.push({ name: 'admin_link', args: {} });
      understood = info = true;
    }

    // no air conditioner: a command to switch it is noted (ac_status says there is none) instead of reaching the meaning router,
    // which read "tắt điều hoà" as a request for the list of every device; the command's other clauses still run
    if (!airs.length && acCommand(raw, roomKeys)) {
      if (asks(raw, text)) return null; // "điều hoà đang bật và đèn": the light must not borrow a question's verb
      c.take(AC_NAMES);
      const on = c.take(ON) !== null;
      const off = c.take(OFF) !== null;
      if (on !== off) lastOn = on; // "tắt điều hoà và đèn": the light borrows the verb
      noAc = true;
      continue;
    }
    const acName = c.take(acKeys);
    if (acName) {
      const roomPhrase = c.take(roomKeys);
      const inRoom = roomPhrase ? airs.filter((d) => d.room === roomPhrases.get(roomPhrase)) : [];
      if (roomPhrase && inRoom.length !== 1) return null;
      const device = acPhrases.get(acName) ?? inRoom[0]?.key;
      const dev = device ? { device } : {};
      if (c.take(AC_LEARN)) {
        calls.push({ name: 'ir_learn', args: dev });
        understood = true;
      } else {
        const off = c.take(OFF) !== null;
        const on = c.take(ON) !== null;
        const up = c.take(AC_UP) !== null;
        const down = c.take(AC_DOWN) !== null;
        if ((on && off) || (up && down) || ((on || off) && asks(raw, text))) return null;
        const n = c.takeRe(/ (?:len |xuong |to |o |muc )?(\d{1,2}) (?:do|c|degrees|degree) /) ?? c.takeRe(/ (?:to |len |xuong |muc )(\d{1,2}) /);
        const fan = AC_FAN.find(([, p]) => c.take(p))?.[0];
        const mode = AC_MODE.find(([, p]) => c.take(p))?.[0];
        while (c.take(AC_TAIL));
        if (!on && !off && !up && !down && !n && !fan && !mode) {
          if (!c.take(AC_ASK)) return null;
          calls.push({ name: 'ac_status', args: {} });
          understood = info = true;
        } else {
          const k = n ? Number(n[1]) : 1;
          if ((up || down) && (k < 1 || k > 5)) return null;
          if (!up && !down && n && (k < AC_MIN_C || k > AC_MAX_C)) return null; // "điều hoà 10 độ": the AI can explain the range
          const target_c = !up && !down && n ? k : undefined;
          // "điều hoà 26 độ", "điều hoà chế độ khô": the owner wants it running at that
          const power = off ? false : on || target_c !== undefined || mode !== undefined ? true : undefined;
          calls.push({ name: 'set_ac', args: { ...dev, ...(power !== undefined && { power }), ...(mode && { mode }), ...(target_c !== undefined && { target_c }), ...((up || down) && { delta: up ? k : -k }), ...(fan && { fan_speed: fan }) } });
          understood = true;
        }
      }
    }

    const journal = JOURNAL.find(([, p]) => c.take(p))?.[0];
    if (journal) {
      while (c.take(PC_TAIL));
      calls.push({ name: 'pc_journal', args: { action: journal } });
      understood = true;
      info = journal !== 'clear';
    }
    // questions about the PC (v23), before "mở" can mean "on" or open an app: "máy đang mở những app nào"
    const disk = c.takeRe(DISK)?.[1]?.replace('xe', 'c');
    const ask = asksMeaning(text) ? undefined : (PC_ASK.find(([, p]) => c.take(p))?.[0] ?? (disk ? 'disks' : undefined));
    // `space` looks at the fullest drive, whichever the owner named
    const drive = ask === undefined || ask === 'disks' || ask === 'space' ? (disk ?? c.takeRe(DRIVE)?.[1])?.toUpperCase() : undefined;
    if (ask || drive) {
      while (c.take(PC_TAIL));
      const what = ask ?? 'disks';
      if (!calls.some((x) => x.name === 'pc_query' && x.args.what === what)) calls.push({ name: 'pc_query', args: { what, ...(drive && what === 'disks' && { drive }) } });
      understood = info = true;
    }
    // before devices: "tắt máy tính" is not a switch
    const power = PC_POWER.find(([, p]) => c.take(p))?.[0];
    if (power) {
      while (c.take(PC_TAIL));
      calls.push({ name: 'pc_power', args: { action: power } });
      understood = true;
    }
    const level = c.takeRe(VOLUME);
    const mute = level ? null : c.take(MUTE) ? true : c.take(UNMUTE) ? false : null;
    if (level || mute !== null) {
      if (level && Number(level[1]) > 100) return null;
      while (c.take(PC_TAIL));
      calls.push({ name: 'pc_volume', args: level ? { level: Number(level[1]) } : { mute: mute! } });
      understood = true;
    }

    // "mở spotify", "vào youtube": before INFO ("gmail" is also the mail question) and before the verb "mở" means "on"
    const app = exactName ? null : c.take(appKeys);
    const site = app ? null : c.take(siteKeys);
    if (app || site) {
      if (!c.take(OPEN)) return null; // "spotify thế nào": not an order to open
      while (c.take(OPEN_TAIL));
      calls.push({ name: 'open', args: app ? { app: APP_PHRASES.get(app)! } : { url: SITE_PHRASES.get(site!)! } });
      understood = true;
    }
    for (const [key, phrases] of MEDIA) {
      if (c.take(phrases)) {
        calls.push({ name: 'media', args: { key } });
        understood = true;
      }
    }

    for (const [call, phrases] of INFO) {
      if (c.take(phrases)) {
        calls.push(call);
        understood = true;
        if (!INFO_ACTS.has(call.name)) info = true;
        if (STRICT.has(call.name)) while (c.take(['ra', 'gium', 'dum'])); // "mở cửa ra", "mở cửa giùm": not fillers elsewhere
      }
    }
    if (c.take(PLANT_ASK)) {
      calls.push({ name: 'plant_status', args: {} });
      understood = info = true;
    } else if (c.take(WATER)) {
      // "tưới cây 15 giây"
      const s = c.takeRe(/ (?:trong |for )?(\d{1,3}) (giay|s|seconds|second|secs|sec) /);
      if (s && (Number(s[1]) < 1 || Number(s[1]) > WATER_MAX_S)) return null;
      calls.push({ name: 'water_plant', args: { ...(s && { seconds: Number(s[1]) }) } });
      understood = true;
    }
    for (const [op, phrases] of FINGER) {
      if (!c.take(phrases)) continue;
      const n = c.takeRe(/ (?:so |number )?(\d{1,3}) /);
      if (!n || Number(n[1]) < 1 || Number(n[1]) > 127) return null;
      calls.push({ name: 'finger', args: { op, id: Number(n[1]) } });
      understood = true;
    }
    if (c.take(CALENDAR)) {
      const day = c.take(['tiep theo', 'sap toi', 'next']) ? 'next' : c.take(['ngay mai', 'mai', 'tomorrow']) ? 'tomorrow' : (c.take(['hom nay', 'today']), 'today');
      calls.push({ name: 'calendar_list', args: { day } });
      understood = info = true;
    }
    const clock = c.take(DATE) ? 'date' : c.take(TIME) ? 'time' : null;
    if (clock) {
      c.take(['hom nay', 'today']);
      c.take(['roi ay', 'roi ta', 'roi', 'ta', 'ay']);
      c.take(['nay']);
      calls.push({ name: 'clock', args: { what: clock } });
      understood = info = true;
    }
    if (c.take(CANCEL_REMINDER)) {
      const n = c.takeRe(/ (?:so )?(\d{1,6}) /);
      if (!n) return null; // which one? the LLM can ask
      calls.push({ name: 'cancel_reminder', args: { id: Number(n[1]) } });
      understood = true;
    }

    for (const [name, phrases] of CI) {
      if (c.take(phrases)) {
        calls.push({ name, args: {} });
        understood = true;
      }
    }

    for (const [name, phrases] of SCENES) {
      // "bắt đầu làm việc nhà" is the housework: "nhà" folds to the particle "nha" (marks kept here, unlike "nhà"/"nha")
      if (name === 'focus' && /việc nhà/iu.test(text.normalize('NFC'))) continue;
      if (c.take(phrases)) {
        c.take(SCENE_START); // "bật chế độ ngủ", "vào chế độ tập trung": starting it is what a scene does
        // "tập trung 45 phút", "focus for 1 hour"
        const d = name === 'focus' ? c.takeRe(/ (?:trong |for )?(\d{1,3}) (phut|p|minutes|minute|mins|min|tieng|gio|hours|hour|h) /) : null;
        const minutes = d ? Number(d[1]) * (/^(tieng|gio|hours|hour|h)$/.test(d[2]!) ? 60 : 1) : undefined;
        if (minutes !== undefined && (minutes < 1 || minutes > 180)) return null;
        calls.push({ name: 'run_scene', args: { name, ...(minutes && { minutes }) } });
        understood = true;
      }
    }

    for (const [metric, phrases] of METRICS) {
      if (metric === 'humidity' && /(?<!\p{L})ấm(?!\p{L})/iu.test(text.normalize('NFC'))) continue; // "ấm" (warm) folds like "ẩm" (humid)
      if (!c.take(phrases)) continue;
      const roomPhrase = c.take(roomKeys);
      const that = !roomPhrase && opts.recent?.room && c.take(THAT_ROOM) ? opts.recent.room : null;
      calls.push({ name: 'get_sensor', args: { metric, room: roomPhrase ? roomPhrases.get(roomPhrase)! : (that ?? opts.defaultRoom) } });
      understood = true;
    }

    const all = c.take(ALL) !== null;
    const on = c.take(ON) !== null;
    const off = c.take(OFF) !== null;
    if ((on && off) || ((on || off) && asks(raw, text))) return null;
    const devicePhrase = c.take(deviceKeys);
    // "tắt nó đi", or a bare "tắt luôn": what was just switched, if this clause names nothing else
    const recent = (opts.recent?.devices ?? []).filter((k) => switches.some((d) => d.key === k));
    const it = !devicePhrase && !all && (on || off) && recent.length > 0 && (c.take(IT) !== null || calls.length === 0) ? recent : null;
    // "có mail gì mới không": "mới" is not "mọi" (all) when the clause only reads something
    if (on || off || devicePhrase || (all && !info)) {
      const want: boolean | null = on ? true : off ? false : lastOn;
      if (want === null) return null;
      let keys = devicePhrase ? devicePhrases.get(devicePhrase)! : all ? switches.map((d) => d.key) : (it ?? []);
      const roomPhrase = c.take(roomKeys);
      if (roomPhrase) keys = keys.filter((k) => reg.get(k)!.room === roomPhrases.get(roomPhrase));
      // "tắt hết" also turns the air conditioner off (the owner's choice, brief 0032 IR9); "bật hết" never turns it on
      const air = all && !devicePhrase && want === false ? airs.filter((d) => !roomPhrase || d.room === roomPhrases.get(roomPhrase)) : [];
      if ((keys.length === 0 && air.length === 0) || (keys.length > 1 && !all && !it)) return null; // nothing, or ambiguous: the LLM can ask
      for (const device of keys) calls.push({ name: 'set_device', args: { device, on: want } });
      for (const d of air) calls.push({ name: 'set_ac', args: { device: d.key, power: false } });
      c.take(['thiet bi', 'devices', 'device']); // "tắt hết thiết bị"
      lastOn = want;
      understood = true;
    }

    if (!understood && c.take(LIST)) {
      calls.push({ name: 'list_devices', args: {} });
      understood = true;
    }

    if (info && !calls.some((x) => x.name === 'set_device')) while (c.take(INFO_TAIL));
    if (c.rest().length > 0) return null;
    const mine = calls.slice(start).map((x) => x.name);
    if (mine.some((n) => STRICT.has(n)) && !c.words().every((w) => POLITE.has(w))) return null;
    if (mine.some((n) => n === 'run_scene' || n === 'set_device' || STRICT.has(n)) && QUESTION.test(` ${raw} `)) return null;
    if (mine.includes('run_scene') && asksFor(text)) return null; // "hướng dẫn tập trung 25 phút"
    if (!understood) continue; // only filler ("Vegas ơi,")
  }
  if (noAc) calls.push({ name: 'ac_status', args: {} });
  return calls.length > 0 ? calls : null;
}

const WEEKDAY_VI = ['Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy'];
const WEEKDAY_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Bây giờ là 14:05." / "Hôm nay là thứ Năm, 19/11/2026.", from the brain's own clock (local time). */
/** Where the admin page is (brief 0037): its address when the Pi gave ADMIN_URL, else the path on the screen's own server. */
export function adminText(url: string | null, lang: Lang): string {
  return url
    ? L(lang, `Trang quản trị: ${url} (mở từ máy có Tailscale).`, `The admin page: ${url} (from a device on Tailscale).`)
    : L(lang, 'Trang quản trị ở /admin.html, cùng địa chỉ với màn VEGAS.', 'The admin page is at /admin.html, on the same address as the VEGAS screen.');
}

export function clockText(what: 'time' | 'date', now: number, lang: Lang): string {
  const d = new Date(now);
  if (what === 'time') {
    const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return L(lang, `Bây giờ là ${t}.`, `It's ${t}.`);
  }
  return L(lang, `Hôm nay là ${WEEKDAY_VI[d.getDay()]}, ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}.`, `Today is ${WEEKDAY_EN[d.getDay()]}, ${d.getDate()} ${MONTH_EN[d.getMonth()]} ${d.getFullYear()}.`);
}

/** VEGAS's own short answer to a bare greeting, no AI (it took 5–13 s); null when `text` is more than a greeting, or starts the day. */
export function greetText(text: string, now: number): string | null {
  const m = GREETING.exec(fold(text));
  if (!m || startsDay(text, now)) return null;
  return m[0].includes('chao') ? greetVi(now) : `Good ${['morning', 'day', 'afternoon', 'evening'][dayPart(now)]}! I'm listening.`;
}

/** What is set up, for the help answer: only commands that work right now are listed. */
export type HelpFeatures = Partial<Record<'scenes' | 'assistant' | 'weather' | 'google' | 'search' | 'vision' | 'ci' | 'plants' | 'door' | 'ac' | 'locate' | 'guests' | 'ear' | 'memory' | 'ai', boolean>>;
const HELP: [keyof HelpFeatures | null, string, string][] = [
  [null, 'bật/tắt thiết bị ("bật đèn")', 'switch devices ("turn on the light")'],
  [null, 'đọc cảm biến ("phòng mấy độ")', 'read sensors ("how warm is it")'],
  [null, 'chế độ ngủ, tập trung ("tập trung 25 phút")', 'sleep and focus ("focus for 25 minutes")'],
  ['scenes', 'các cảnh của sếp ("chế độ xem phim")', 'your own scenes ("movie mode")'],
  [null, 'giờ và ngày ("mấy giờ rồi")', 'the time and date ("what time is it")'],
  [null, 'danh sách mua sắm và việc cần làm ("thêm sữa vào danh sách mua", "việc cần làm", "xong việc 2")', 'a shopping list and a to-do list ("add milk to the shopping list", "my to-do list", "done task 2")'],
  [null, 'quy đổi đơn vị và tiền ("5 km bằng bao nhiêu dặm", "100 đô sang tiền Việt")', 'convert units and money ("5 km to miles", "100 USD to VND")'],
  [null, 'trạng thái hệ thống ("/status")', 'system status ("/status")'],
  [null, 'địa chỉ trang quản trị ("trang quản trị ở đâu")', 'where the admin page is ("open admin")'],
  ['assistant', 'nhắc việc ("nhắc tôi 3 giờ chiều gọi mẹ", "nhắc tôi đổ rác 21h mỗi thứ hai"), hẹn giờ ("hẹn giờ 10 phút"), báo thức ("báo thức 6 giờ sáng mỗi ngày")', 'reminders ("remind me at 5pm to call mom"), timers ("set a timer for 10 minutes"), alarms ("alarm 6am daily")'],
  ['assistant', 'tóm tắt ngày ("tóm tắt hôm nay")', 'a daily briefing ("briefing")'],
  ['weather', 'thời tiết', 'the weather'],
  ['google', 'lịch và mail ("lịch hôm nay", "mail mới")', 'calendar and mail ("calendar today", "new mail")'],
  ['search', 'tìm hiểu trên web ("nghiên cứu …")', 'web research ("research …")'],
  ['vision', 'nhìn camera ("trên bàn có gì")', 'look through the camera ("what is on the desk")'],
  ['ci', 'build trên GitHub ("tình trạng build", "tại sao build lỗi")', 'GitHub builds ("build status", "why did the build fail")'],
  ['plants', 'tưới cây ("cây có cần tưới không")', 'water the plants ("does the plant need water")'],
  ['door', 'khoá cửa ("cửa đã khoá chưa")', 'the door lock ("is the door locked")'],
  ['ac', 'điều hoà ("bật điều hoà 26 độ", "học remote điều hoà")', 'the air conditioner ("set the AC to 26", "learn the AC remote")'],
  ['locate', 'vị trí điện thoại ("tôi đang ở đâu")', 'where your phone is ("where am I")'],
  ['guests', 'chế độ có khách ("có khách")', 'guest mode ("guest mode on")'],
  ['ear', 'nghe âm thanh trong nhà ("bật nghe âm thanh")', 'listen for sounds at home ("listen for sounds")'],
  ['memory', 'ghi nhớ ("nhớ là tôi dậy lúc 6 giờ", "em nhớ gì về tôi")', 'remember things ("remember that I wake at 6", "what do you remember")'],
  ['ai', 'và trả lời câu hỏi khác bằng AI', 'and answer other questions with AI'],
];

/** "Em làm được: …", listing only what `f` says is set up. */
export function helpText(f: HelpFeatures, lang: Lang): string {
  const items = HELP.filter(([k]) => !k || f[k]).map(([, vi, en]) => L(lang, vi, en));
  return `${L(lang, 'Em làm được', 'I can')}: ${items.join('; ')}.`;
}
