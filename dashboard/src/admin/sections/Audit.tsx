import { History } from 'lucide-react';
import { api, time, useLoad } from '../api';
import type { AuditRow } from '../api';
import { CONFIG, MODULE, OPTION, SETTING } from '../labels';
import { pixel } from '@astryxdesign/core/Table';
import { DataTable, Empty, Loading, Note, Problem, Title } from '../ui';

const ACTION: Record<string, string> = { setting: 'Đổi cài đặt', 'setting.reset': 'Về mặc định', 'config.save': 'Lưu', 'config.restore': 'Khôi phục', 'reminder.move': 'Dời lời nhắc', restart: 'Khởi động lại', 'restart.result': 'Kết quả khởi động lại', module: 'Bật/tắt tính năng', 'module.config': 'Cấu hình tính năng', 'memory.edit': 'Sửa mục nhớ' };
const DONE: Record<string, string> = { asked: 'đã gửi lệnh', sent: 'đã gửi (không chờ trả lời)', ok: 'xong', too_soon: 'quá sớm', stale: 'quá trễ', failed: 'lỗi', unknown_service: 'tên lạ' };
const FILE: Record<string, string> = { scenes: 'Cảnh', rules: 'Luật', pc: 'Việc trên máy tính' };

/** How a value reads: clock times for a reminder, on/off for a switch, names for options. */
function value(r: AuditRow, v: string | null): string {
  if (v === null) return '—';
  if (r.action === 'reminder.move' && /^\d+$/.test(v)) return time(Number(v));
  if (r.action.startsWith('setting') && /^\d+\.\d+$/.test(v)) return v.replace('.', ',');
  return v === 'true' ? 'bật' : v === 'false' ? 'tắt' : v === 'repo' ? 'bản gốc' : (OPTION[v] ?? DONE[v] ?? v);
}

/** Nhật ký thay đổi: every change made in Cài đặt (brief 0034 S7, B5): when, what, old → new. Never a secret. */
export default function Audit() {
  const { data, error } = useLoad(() => api<AuditRow[]>('/api/audit?limit=1000'), 30_000);
  if (!data) return <Loading error={error} />;
  if (!data.length)
    return (
      <>
        <Empty title="Chưa có thay đổi nào" hint="Đổi cài đặt, bật tắt tính năng, lưu cảnh hay luật, dời lời nhắc, sửa điều đã nhớ đều được ghi ở đây." icon={History} />
        <Alerts />
      </>
    );
  const target = (r: AuditRow) => SETTING[r.target]?.label ?? CONFIG[r.target]?.label ?? (r.action === 'module' ? MODULE[r.target]?.label : undefined) ?? FILE[r.target] ?? r.target;
  return (
    <>
      {error && <Problem error={error} />}
      <DataTable
        label="Nhật ký thay đổi"
        idKey="id"
        data={data as (AuditRow & Record<string, unknown>)[]}
        empty="Không có."
        phone={['ts', 'target', 'change']}
        search={(r) => `${ACTION[r.action] ?? r.action} ${target(r)} ${r.before ?? ''} ${r.after ?? ''}`}
        columns={[
          { key: 'ts', header: 'Lúc', sortable: true, width: pixel(112), renderCell: (r) => time(r.ts) },
          { key: 'action', header: 'Việc', sortable: true, renderCell: (r) => ACTION[r.action] ?? r.action },
          { key: 'target', header: 'Cái gì', sortable: true, renderCell: (r) => <span className="admin-wrap">{target(r)}</span> },
          { key: 'change', header: 'Cũ → mới', renderCell: (r) => <span className="admin-wrap">{`${value(r, r.before)} → ${value(r, r.after)}`}</span> },
        ]}
      />
      <Note>Em giữ 1.000 thay đổi gần nhất. Lệnh bật tắt, tưới cây hay huỷ nhắc nằm ở Lịch sử lệnh.</Note>
      <Alerts />
    </>
  );
}

interface AlertRow { ts: number; level: string; label: string; ok: boolean }
const LEVEL: Record<string, string> = { urgent: 'Khẩn (có chuông)', normal: 'Thường', low: 'Nhẹ' };

/** Cảnh báo đã gửi (brief 0035 T6): what went to Telegram in the last 30 days, title only. */
function Alerts() {
  const { data, error } = useLoad(() => api<AlertRow[]>('/api/alerts'), 60_000);
  return (
    <>
      <Title>Cảnh báo đã gửi</Title>
      {!data ? (
        <Loading error={error} />
      ) : (
        <DataTable
          label="Cảnh báo đã gửi"
          idKey="key"
          data={data.map((a, i) => ({ ...a, key: `${a.ts}-${i}` }))}
          empty="Chưa gửi cảnh báo nào qua Telegram trong 30 ngày qua."
          phone={['ts', 'label', 'ok']}
          columns={[
            { key: 'ts', header: 'Lúc', sortable: true, width: pixel(112), renderCell: (a) => time(a.ts) },
            { key: 'level', header: 'Mức', sortable: true, renderCell: (a) => LEVEL[a.level] ?? a.level },
            { key: 'label', header: 'Cảnh báo', renderCell: (a) => <span className="admin-wrap">{a.label}</span> },
            { key: 'ok', header: 'Kết quả', sortable: true, renderCell: (a) => (a.ok ? 'đã tới' : 'lỗi gửi') },
          ]}
        />
      )}
      <Note>Gửi qua Telegram trong 30 ngày qua, chỉ có tiêu đề. Khi sếp ở nhà, cảnh báo thường chỉ hiện trên màn nên không có ở đây.</Note>
    </>
  );
}
