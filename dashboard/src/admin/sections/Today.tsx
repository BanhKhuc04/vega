import { Card } from '@astryxdesign/core/Card';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { Bell, Bot, Cpu, DatabaseBackup, HardDrive, HeartPulse, MapPin, Thermometer } from 'lucide-react';
import { api, ago, usd, useLoad } from '../api';
import type { Costs, Overview, Series } from '../api';
import { DataTable, Dot, Loading, METRIC, Note, Problem, Spark, Stat, Stats, Title } from '../ui';
import type { Tone } from '../ui';

const DAY = 86_400_000;

/** Hôm nay: the Pi, AI spending, devices, reminders, presence, backup, disk, the Pi 3 watchdog, sensors, problems, containers. */
export default function Today() {
  const { data, error } = useLoad(
    () => Promise.all([api<Overview>('/api/overview'), api<{ series: Series[] }>('/api/history?hours=24').catch(() => ({ series: [] })), api<Costs>('/api/costs?days=7').catch(() => null)]),
    30_000,
  );
  if (!data) return <Loading error={error} />;
  const [o, hist, costs] = data;
  const { health: h, pi: p } = o;
  const b = h?.backup;
  const health = (x: string): Tone => (x === 'unhealthy' ? 'error' : x === 'healthy' ? 'success' : 'neutral');
  // AI spending per day of the last 7, oldest first, as a line
  const spent: Series = { device: 'ai', metric: 'usd', points: [] };
  for (let i = 6; i >= 0; i--) {
    const day = new Date(o.now - i * DAY).toLocaleDateString('sv-SE');
    spent.points.push([o.now - i * DAY, (costs?.rows ?? []).filter((r) => r.day === day).reduce((a, r) => a + r.usd, 0)]);
  }
  const week = spent.points.reduce((a, x) => a + x[1], 0);
  const sensors = hist.series.filter((s) => s.points.length > 1 && METRIC[s.metric]);
  return (
    <>
      {error && <Problem error={error} />}
      {h?.problems.map((x) => <Problem key={x.title + x.detail} error={`${x.title} · ${x.detail}`} />)}
      <Stats>
        <Stat
          label="Pi"
          icon={Thermometer}
          value={p?.tempC != null ? `${Math.round(p.tempC)} °C` : '—'}
          sub={p ? `CPU ${p.cpuPct ?? '—'}% · RAM ${p.memPct ?? '—'}%${p.uptimeS != null ? ` · chạy ${Math.floor(p.uptimeS / 86400)} ngày` : ''}` : 'chưa có số đo'}
          tone={p?.tempC != null && p.tempC >= 75 ? 'warning' : undefined}
          {...(p?.memPct != null && { bar: { value: p.memPct, max: 100 } })}
        />
        <Stat label="AI hôm nay" icon={Bot} value={usd(o.usage.usd)} sub={`trên ${usd(o.usage.budgetUsd)} · ${o.usage.calls} lần gọi`} tone={o.usage.usd >= o.usage.budgetUsd ? 'error' : o.usage.usd >= o.usage.budgetUsd * 0.8 ? 'warning' : undefined} bar={{ value: o.usage.usd, max: o.usage.budgetUsd }} />
        <Stat label="Thiết bị" icon={Cpu} value={`${o.devices.online}/${o.devices.total}`} sub="đang online" tone={o.devices.online < o.devices.total ? 'warning' : 'success'} bar={{ value: o.devices.online, max: Math.max(o.devices.total, 1) }} />
        <Stat label="Lời nhắc" icon={Bell} value={String(o.reminders)} sub="đang chờ (cả hẹn giờ, báo thức)" />
        <Stat label="Bạn" icon={MapPin} value={o.presence ? (o.presence.home === true ? 'ở nhà' : o.presence.home === false ? 'đi vắng' : 'có vị trí') : '—'} sub={o.presence ? o.presence.device : 'chưa có điện thoại (OwnTracks)'} at={o.presence?.updated ?? null} />
        <Stat
          label="Backup"
          icon={DatabaseBackup}
          value={!h ? 'không ở máy này' : !b ? 'chưa có' : b.ok ? ago(Date.parse(b.ts), o.now) : 'lỗi'}
          sub={b ? (b.ok ? (b.offsite ? 'có cả bản ngoài Pi' : 'chỉ trên Pi') : (b.error ?? '')) : ''}
          tone={!h ? 'neutral' : !b || !b.ok || !b.offsite ? 'warning' : 'success'}
        />
        <Stat label="Ổ đĩa" icon={HardDrive} value={h?.diskFreePct != null ? `${Math.round(h.diskFreePct)}%` : '—'} sub="còn trống" tone={h?.diskFreePct != null && h.diskFreePct < 10 ? 'error' : undefined} {...(h?.diskFreePct != null && { bar: { value: 100 - h.diskFreePct, max: 100 } })} />
        <Stat label="Pi 3 watchdog" icon={HeartPulse} value={h?.watchAt != null ? ago(h.watchAt, o.now) : '—'} sub={h?.watchAt != null ? 'nhịp tim gần nhất' : 'chưa cài'} tone={h?.watchAt == null ? 'neutral' : o.now - h.watchAt > 300_000 ? 'error' : 'success'} />
      </Stats>

      <Title>Xu hướng</Title>
      <div className="admin-grid-cards">
        <Card padding={3}>
          <VStack gap={1}>
            <Text type="supporting">AI 7 ngày</Text>
            <Text type="large" weight="semibold" hasTabularNumbers>
              {usd(week)}
            </Text>
            <Spark s={spent} width={200} />
          </VStack>
        </Card>
        {sensors.map((s) => (
          <Card key={`${s.device}|${s.metric}`} padding={3}>
            <VStack gap={1}>
              <Text type="supporting">{`${METRIC[s.metric]} · ${s.device}`}</Text>
              <Text type="large" weight="semibold" hasTabularNumbers>
                {String(Math.round(s.points.at(-1)![1] * 10) / 10)}
              </Text>
              <Spark s={s} width={200} />
            </VStack>
          </Card>
        ))}
      </div>
      {!sensors.length && <Note>Chưa có số đo cảm biến 24 giờ qua.</Note>}

      {!h ? (
        <Note>Kiểm tra sức khoẻ chỉ chạy trên Pi (HEALTH_WATCH=1): container, ổ đĩa, nhiệt độ, backup.</Note>
      ) : (
        <>
          <Title>{`Container${h.reportedAt ? ` · báo ${ago(h.reportedAt, o.now)}` : ''}`}</Title>
          {h.services ? (
            <DataTable
              label="Container"
              idKey="name"
              data={h.services}
              empty="Không có container nào."
              search={(s) => `${s.name} ${s.state} ${s.health}`}
              columns={[
                { key: 'name', header: 'Dịch vụ', sortable: true },
                { key: 'state', header: 'Trạng thái', sortable: true, renderCell: (s) => <Dot tone={s.state === 'running' ? 'success' : 'error'} label={s.state} /> },
                { key: 'health', header: 'Sức khoẻ', sortable: true, renderCell: (s) => <Dot tone={health(s.health)} label={s.health} /> },
                { key: 'restarts', header: 'Khởi động lại', align: 'end', sortable: true },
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
