import { ago, api, useLoad } from '../api';
import type { Access as AccessInfo } from '../api';
import { Loading, Note, Problem, Rows } from '../ui';

/** Quyền truy cập: what VEGAS may reach. Never a key or token, only what is connected. */
export default function Access() {
  const { data: a, error } = useLoad(() => api<AccessInfo>('/api/access'));
  if (!a) return <Loading error={error} />;
  const rows = [
    ['Google', a.google ? a.google.join(', ') : 'chưa kết nối'],
    ['GitHub', a.github ? `chỉ đọc Actions: ${a.github.join(', ')}` : 'chưa kết nối'],
    ['AI', Object.entries(a.ai).map(([k, v]) => `${k}: ${v ?? 'tắt'}`).join(' · ')],
    ['Giọng nói thành chữ', a.speechToText ?? 'chỉ trình duyệt'],
    ['Tìm web', a.webSearch ? 'Tavily' : 'tắt'],
    ['Camera', a.cameraLastUsed ? `chụp lần cuối ${ago(a.cameraLastUsed)}` : 'chưa chụp lần nào'],
    ['Vị trí điện thoại', a.phone ? `${a.phone.device}, điểm cuối ${ago(a.phone.updated)} (chỉ giữ điểm mới nhất)` : 'không có điện thoại'],
  ].map(([what, v]) => ({ what: what!, v: v! }));
  return (
    <>
      {error && <Problem error={error} />}
      <Rows label="Quyền truy cập" idKey="what" data={rows} columns={[{ key: 'what', header: 'Cái gì' }, { key: 'v', header: 'Quyền', renderCell: (r) => <span className="admin-wrap">{r.v}</span> }]} />
      <Note>Đổi quyền trong infra/pi/brain.env và .env trên Pi. Nội dung bên ngoài (mail, log, trang web) không bao giờ kích hoạt được hành động.</Note>
    </>
  );
}
