import { Card } from '@astryxdesign/core/Card';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { Bell, Bot, Cpu, HeartPulse, MapPin, Thermometer } from 'lucide-react';
import { api, ago, problemText, usd, useLoad } from '../api';
import type { Costs, Overview, Series } from '../api';
import { Loading, METRIC, Note, Problem, Spark, Stat, Stats, Title, UNIT } from '../ui';

const DAY = 86_400_000;

/** Where the owner is; a location older than a day is not where they are now. */
export function presence(o: Pick<Overview, 'now' | 'presence'>): string {
  const p = o.presence;
  if (!p) return '—';
  if (o.now - p.updated > DAY) return `không rõ (${ago(p.updated, o.now)})`;
  return p.home === true ? 'ở nhà' : p.home === false ? 'đi vắng' : 'có vị trí';
}

/** Hôm nay: a summary (brief 0035 T2): the Pi, AI spending, devices, reminders, presence, one line for the system, sensor
 * trends, and every problem. Containers, backup, disk and the Pi 3 in detail are on Hệ thống. */
export default function Today() {
  const { data, error } = useLoad(
    () => Promise.all([api<Overview>('/api/overview'), api<{ series: Series[] }>('/api/history?hours=24').catch(() => ({ series: [] })), api<Costs>('/api/costs?days=7').catch(() => null)]),
    30_000,
  );
  if (!data) return <Loading error={error} />;
  const [o, hist, costs] = data;
  const { health: h, pi: p } = o;
  const b = h?.backup;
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
      {h?.problems.map((x) => <Problem key={x.title + x.detail} error={problemText(x, h, o.now)} />)}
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
        <Stat label="Sếp" icon={MapPin} value={presence(o)} sub={o.presence ? o.presence.device : 'chưa có điện thoại (OwnTracks)'} at={o.presence?.updated ?? null} />
        <Stat
          label="Hệ thống"
          icon={HeartPulse}
          value={!h ? '—' : h.problems.length ? `${h.problems.length} vấn đề` : 'ổn'}
          sub={!h ? 'chỉ kiểm tra trên Pi' : [b ? (b.ok ? `backup ${ago(Date.parse(b.ts), o.now)}` : 'backup lỗi') : 'chưa có backup', h.diskFreePct != null && `ổ đĩa còn ${Math.round(h.diskFreePct)}%`, h.watchAt != null && `Pi 3 ${ago(h.watchAt, o.now)}`].filter(Boolean).join(' · ')}
          tone={!h ? 'neutral' : h.problems.length ? 'error' : 'success'}
        />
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
                {`${Math.round(s.points.at(-1)![1] * 10) / 10} ${UNIT[s.metric]}`}
              </Text>
              <Spark s={s} width={200} />
            </VStack>
          </Card>
        ))}
      </div>
      {!sensors.length && <Note>Chưa có số đo cảm biến 24 giờ qua.</Note>}
    </>
  );
}
