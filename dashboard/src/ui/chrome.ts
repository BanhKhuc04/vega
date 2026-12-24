import type { ConnState, Snapshot } from '../data/types';
import { PICKABLE, writeStoredQuality } from '../quality';
import type { Quality } from '../quality';
import type { HudApi } from '../hud';

export const CONN_LABEL: Record<ConnState, string> = {
  live: 'Trực tuyến',
  reconnecting: 'Đang nối lại',
  offline: 'Mất kết nối',
  sim: 'Mô phỏng',
};
const CONN_TITLE: Record<ConnState, string> = {
  live: 'Đã nối với broker',
  reconnecting: 'Mất broker, đang thử lại. Đang hiện trạng thái biết gần nhất',
  offline: 'Không tới được broker. Đang hiện dữ liệu mẫu',
  sim: 'Dữ liệu mô phỏng, không có broker',
};

export function renderConn(s: Pick<Snapshot, 'conn'>, root: ParentNode = document): void {
  const chip = root.querySelector<HTMLElement>('#conn');
  const txt = root.querySelector<HTMLElement>('#connTxt');
  if (!chip || !txt) return;
  chip.dataset.state = s.conn;
  chip.title = CONN_TITLE[s.conn];
  txt.textContent = CONN_LABEL[s.conn];
}

/** Header chip of the Vision camera (M7): only when it is unplugged. */
export function renderCam(s: Pick<Snapshot, 'camera'>, root: ParentNode = document): void {
  const chip = root.querySelector<HTMLElement>('#camChip');
  if (chip) chip.hidden = s.camera !== false;
}

/** Header chip of the owner's presence (M8): only while the phone says away. */
export function renderHome(s: Pick<Snapshot, 'home'>, root: ParentNode = document): void {
  const chip = root.querySelector<HTMLElement>('#awayChip');
  if (chip) chip.hidden = s.home !== false;
}

/** Header chip of the AI on the owner's PC (M15): while the last answer came from it. */
export function renderLocalAi(s: Pick<Snapshot, 'localAi'>, root: ParentNode = document): void {
  const chip = root.querySelector<HTMLElement>('#aiChip');
  if (chip) chip.hidden = !s.localAi;
}

/** Header chip of the voice agent's microphone: what it listens for (0012 R7), or why it does not. Hidden while no agent runs. */
export function renderMic(s: Pick<Snapshot, 'mic' | 'events'>, root: ParentNode = document): void {
  const chip = root.querySelector<HTMLElement>('#micChip');
  if (!chip) return;
  chip.hidden = s.mic === null;
  chip.dataset.state = s.mic ?? '';
  chip.title =
    s.mic === 'missing' ? 'Trợ lý giọng nói không có micro (bị rút ra?)'
    : s.mic === 'off' ? 'Micro đã tắt bằng phím tắt (Ctrl+Alt+M để mở)'
    : s.events ? 'Đang nghe từ gọi và âm thanh (chuông báo khói, chuông cửa…); không lưu âm thanh'
    : 'Chỉ nghe từ gọi; không có âm thanh nào ra ngoài trước đó';
  chip.querySelector('b')!.textContent = s.mic === 'missing' ? 'Không có mic' : s.mic === 'off' ? 'Mic tắt' : s.events ? 'Mic: sự kiện' : 'Mic: từ gọi';
}

export function nextTier(q: Quality): Quality {
  const i = PICKABLE.indexOf(q); // css (kiosk) -> full
  return PICKABLE[(i + 1) % PICKABLE.length]!;
}

export function renderQuality(q: Quality, auto: boolean, root: ParentNode = document): void {
  const btn = root.querySelector<HTMLButtonElement>('#qBtn');
  const txt = root.querySelector<HTMLElement>('#qTxt');
  if (!btn || !txt) return;
  txt.textContent = q.toUpperCase();
  btn.setAttribute('aria-label', `Chất lượng hình: ${q}${auto ? ' (tự chọn)' : ''}. Bấm để đổi`);
  btn.title = auto ? 'Tự hạ vì màn hình vẽ chậm. Bấm để đổi' : 'Chất lượng hình: full / lite. Bấm để đổi';
}

/** Manual change: remembered, then the page reloads so WebGL can be created (or not) from scratch. */
export function bindQualityButton(hud: Pick<HudApi, 'getQuality' | 'isAutoQuality' | 'onQuality'>, reload: () => void = () => location.reload()): void {
  const btn = document.querySelector<HTMLButtonElement>('#qBtn');
  if (!btn) return;
  let auto = false;
  renderQuality(hud.getQuality(), false);
  hud.onQuality((q) => {
    auto = true;
    renderQuality(q, auto);
  });
  btn.addEventListener('click', () => {
    writeStoredQuality(nextTier(hud.getQuality()));
    const url = new URL(location.href);
    if (url.searchParams.has('quality')) {
      url.searchParams.delete('quality'); // a manual choice beats the URL from now on
      history.replaceState(null, '', url);
    }
    reload();
  });
}
