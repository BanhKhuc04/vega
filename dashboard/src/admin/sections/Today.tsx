import { api, ago, usd, useLoad } from '../api';
import type { Overview } from '../api';
import { Dot, Loading, Note, Problem, Rows, Stat, Stats, Title } from '../ui';
import type { Tone } from '../ui';

/** Hôm nay: the Pi, AI spending, devices, reminders, presence, backup, disk, the Pi 3 watchdog, problems, containers. */
export default function Today() {
  const { data: o, error } = useLoad(() => api<Overview>('/api/overview'), 30_000);
  if (!o) return <Loading error={error} />;
  const { health: h, pi: p } = o;
  const b = h?.backup;
  const health = (x: string): Tone => (x === 'unhealthy' ? 'error' : x === 'healthy' ? 'success' : 'neutral');
  return (
    <>
      {error && <Problem error={error} />}
      <Stats>
        <Stat label="Pi" value={p?.tempC != null ? `${Math.round(p.tempC)} °C` : '—'} sub={p ? `CPU ${p.cpuPct ?? '—'}% · RAM ${p.memPct ?? '—'}%${p.uptimeS != null ? ` · chạy ${Math.floor(p.uptimeS / 86400)} ngày` : ''}` : 'chưa có số đo'} tone={p?.tempC != null && p.tempC >= 75 ? 'warning' : undefined} />
        <Stat label="AI hôm nay" value={usd(o.usage.usd)} sub={`trên ${usd(o.usage.budgetUsd)} · ${o.usage.calls} lần gọi`} tone={o.usage.usd >= o.usage.budgetUsd ? 'error' : undefined} />
        <Stat label="Thiết bị" value={`${o.devices.online}/${o.devices.total}`} sub="đang online" tone={o.devices.online < o.devices.total ? 'warning' : 'success'} />
        <Stat label="Lời nhắc" value={String(o.reminders)} sub="đang chờ" />
        <Stat label="Bạn" value={o.presence ? (o.presence.home === true ? 'ở nhà' : o.presence.home === false ? 'đi vắng' : 'có vị trí') : '—'} sub={o.presence ? `${o.presence.device} · ${ago(o.presence.updated, o.now)}` : 'chưa có điện thoại (OwnTracks)'} />
        <Stat label="Backup" value={!h ? 'không ở máy này' : !b ? 'chưa có' : b.ok ? ago(Date.parse(b.ts), o.now) : 'lỗi'} sub={b ? (b.ok ? (b.offsite ? 'có cả bản ngoài Pi' : 'chỉ trên Pi') : (b.error ?? '')) : ''} tone={!h ? 'neutral' : !b || !b.ok || !b.offsite ? 'warning' : 'success'} />
        <Stat label="Ổ đĩa" value={h?.diskFreePct != null ? `${Math.round(h.diskFreePct)}%` : '—'} sub="còn trống" tone={h?.diskFreePct != null && h.diskFreePct < 10 ? 'error' : undefined} />
        <Stat label="Pi 3 watchdog" value={h?.watchAt != null ? ago(h.watchAt, o.now) : '—'} sub={h?.watchAt != null ? 'nhịp tim gần nhất' : 'chưa cài'} tone={h?.watchAt == null ? 'neutral' : o.now - h.watchAt > 300_000 ? 'error' : 'success'} />
      </Stats>
      {!h ? (
        <Note>Kiểm tra sức khoẻ chỉ chạy trên Pi (HEALTH_WATCH=1): container, ổ đĩa, nhiệt độ, backup.</Note>
      ) : (
        <>
          <Title>{h.problems.length ? `Sự cố (${h.problems.length})` : 'Không có sự cố'}</Title>
          {h.problems.map((x) => (
            <Problem key={x.title + x.detail} error={`${x.title} · ${x.detail}`} />
          ))}
          <Title>{`Container${h.reportedAt ? ` · báo ${ago(h.reportedAt, o.now)}` : ''}`}</Title>
          {h.services ? (
            <Rows
              label="Container"
              idKey="name"
              data={h.services}
              columns={[
                { key: 'name', header: 'Dịch vụ' },
                { key: 'state', header: 'Trạng thái', renderCell: (s) => <Dot tone={s.state === 'running' ? 'success' : 'error'} label={s.state} /> },
                { key: 'health', header: 'Sức khoẻ', renderCell: (s) => <Dot tone={health(s.health)} label={s.health} /> },
                { key: 'restarts', header: 'Khởi động lại', align: 'end' },
              ]}
            />
          ) : (
            <Note>Chưa có báo cáo từ health.sh.</Note>
          )}
        </>
      )}
    </>
  );
}
