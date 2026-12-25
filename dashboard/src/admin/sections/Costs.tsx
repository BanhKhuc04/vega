import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { pixel, proportional } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { CalendarDays, PiggyBank, TrendingUp, Wallet } from 'lucide-react';
import { api, usd, useLoad } from '../api';
import type { Costs as CostRows } from '../api';
import { TASK } from '../labels';
import { DataTable, Empty, Loading, Note, Problem, Stat, Stats, Title } from '../ui';

const dm = (day: string) => `${Number(day.slice(8))}/${Number(day.slice(5, 7))}`;
const PROVIDER: Record<string, string> = { ollama: 'AI riêng' };

/** Chi phí: AI spending of the last 30 days: per day against the budget, per feature, per provider. */
export default function Costs() {
  const { data: c, error } = useLoad(() => api<CostRows>('/api/costs?days=30'));
  if (!c) return <Loading error={error} />;
  const days = new Map<string, { day: string; total: number; calls: number; parts: string[] }>();
  const tasks = new Map<string, { task: string; usd: number; calls: number }>();
  for (const r of c.rows) {
    const d = days.get(r.day) ?? { day: r.day, total: 0, calls: 0, parts: [] };
    d.total += r.usd;
    d.calls += r.calls;
    d.parts.push(`${TASK[r.task] ?? r.task} ${usd(r.usd)} (${r.calls})`);
    days.set(r.day, d);
    const t = tasks.get(r.task) ?? { task: r.task, usd: 0, calls: 0 };
    t.usd += r.usd;
    t.calls += r.calls;
    tasks.set(r.task, t);
  }
  if (!days.size) return <Empty title="Không tiêu đồng AI nào trong 30 ngày qua" hint="Lệnh chạy cục bộ không tốn gì; chi phí AI hiện ở đây khi có." icon={PiggyBank} />;
  const list = [...days.values()];
  const sum = list.reduce((a, d) => a + d.total, 0);
  const budget = Math.max(c.budgetUsd, 1e-9);
  const top = list.reduce((a, d) => (d.total > a.total ? d : a));
  const over = list.filter((d) => d.total >= budget).length;
  // scaled to the dearest day, so small days still show; the budget line only when it fits on that scale
  const max = Math.max(top.total * 1.25, 1e-9);
  const line = budget <= max ? 60 - (budget / max) * 56 : null;
  // every calendar day of the 30, so a gap of days without AI shows as a gap (rows hold only days with spending)
  const chrono = Array.from({ length: 30 }, (_, i) => {
    const day = new Date(Date.now() - (29 - i) * 86_400_000).toLocaleDateString('sv-SE');
    return { day, total: days.get(day)?.total ?? 0 };
  });
  return (
    <>
      {error && <Problem error={error} />}
      <Stats>
        <Stat label="Hôm nay" icon={Wallet} value={usd(chrono[29]!.total)} sub={`trên ${usd(c.budgetUsd)}`} bar={{ value: chrono[29]!.total, max: budget }} tone={chrono[29]!.total >= budget ? 'error' : chrono[29]!.total >= budget * 0.8 ? 'warning' : undefined} />
        <Stat label="30 ngày qua" icon={Wallet} value={usd(sum)} sub={`${list.reduce((a, d) => a + d.calls, 0)} lần gọi`} />
        <Stat label="Trung bình mỗi ngày có dùng" icon={TrendingUp} value={usd(sum / list.length)} sub={`${list.length} ngày có chi`} bar={{ value: sum / list.length, max: budget }} />
        <Stat label="Ngân sách mỗi ngày" icon={PiggyBank} value={usd(c.budgetUsd)} sub={over ? `${over} ngày chạm trần` : 'chưa ngày nào chạm trần'} tone={over ? 'warning' : 'success'} />
        <Stat label="Ngày tốn nhất" icon={CalendarDays} value={usd(top.total)} sub={dm(top.day)} />
      </Stats>

      <Title>Từng ngày</Title>
      <svg className="admin-bars" viewBox={`0 0 ${chrono.length * 10} 60`} width="100%" height="80" preserveAspectRatio="none" role="img" aria-label={`Chi phí 30 ngày qua, ${list.length} ngày có chi, cao nhất ${usd(top.total)} ngày ${dm(top.day)}`}>
        {line !== null && <line x1="0" x2={chrono.length * 10} y1={line} y2={line} className="admin-bars-budget" vectorEffect="non-scaling-stroke" />}
        {chrono.map((d, i) => (
          <rect key={d.day} x={i * 10 + 1.5} width="7" y={60 - (d.total / max) * 56} height={d.total ? Math.max((d.total / max) * 56, 0.5) : 0} className={d.total >= budget ? 'admin-bars-over' : undefined}>
            <title>{`${dm(d.day)}: ${usd(d.total)}`}</title>
          </rect>
        ))}
      </svg>
      <div className="admin-axis" aria-hidden="true">
        {[chrono[0]!, chrono[15]!, chrono[29]!].map((d, i) => (
          <Text key={d.day} type="supporting">
            {i === 2 ? 'hôm nay' : dm(d.day)}
          </Text>
        ))}
      </div>
      <DataTable
        label="Chi phí theo ngày"
        idKey="day"
        data={list}
        empty="Không có ngày nào."
        phone={['day', 'total', 'parts']}
        columns={[
          { key: 'day', header: 'Ngày', sortable: true, width: pixel(88), renderCell: (d) => dm(d.day) },
          { key: 'total', header: 'Tổng', align: 'end', sortable: true, width: pixel(104), renderCell: (d) => usd(d.total) },
          { key: 'bar', header: 'So với ngân sách', renderCell: (d) => <ProgressBar label={`${dm(d.day)}: ${Math.round((d.total / budget) * 100)}% ngân sách ngày`} isLabelHidden value={Math.min(d.total, budget)} max={budget} variant={d.total >= budget ? 'error' : 'accent'} /> },
          { key: 'parts', header: 'Theo việc', width: proportional(3), renderCell: (d) => <span className="admin-wrap">{d.parts.join(' · ')}</span> },
        ]}
      />

      <Title>Theo việc</Title>
      <DataTable
        label="Chi phí theo việc"
        idKey="task"
        data={[...tasks.values()].sort((a, b) => b.usd - a.usd)}
        empty="Không có."
        phone={['task', 'usd', 'calls']}
        columns={[
          { key: 'task', header: 'Việc', sortable: true, renderCell: (t) => TASK[t.task] ?? t.task },
          { key: 'usd', header: 'Chi phí', align: 'end', sortable: true, renderCell: (t) => usd(t.usd) },
          { key: 'calls', header: 'Lần gọi', align: 'end', sortable: true },
          { key: 'share', header: 'Phần', renderCell: (t) => <ProgressBar label={`${TASK[t.task] ?? t.task}: ${Math.round((t.usd / sum) * 100)}%`} isLabelHidden value={t.usd} max={sum} /> },
        ]}
      />

      {c.providers && c.providers.length > 0 && (
        <>
          <Title>Theo nhà cung cấp</Title>
          <DataTable
            label="Chi phí theo nhà cung cấp"
            idKey="provider"
            data={c.providers}
            empty="Không có."
            phone={['provider', 'usd', 'calls']}
            columns={[
              { key: 'provider', header: 'Nguồn', sortable: true, renderCell: (p) => PROVIDER[p.provider] ?? p.provider },
              { key: 'usd', header: 'Chi phí', align: 'end', sortable: true, renderCell: (p) => usd(p.usd) },
              { key: 'calls', header: 'Lần gọi', align: 'end', sortable: true },
              { key: 'share', header: 'Phần', renderCell: (p) => <ProgressBar label={`${p.provider}: ${Math.round((p.usd / Math.max(sum, 1e-9)) * 100)}%`} isLabelHidden value={p.usd} max={Math.max(sum, 1e-9)} /> },
            ]}
          />
        </>
      )}
      <Note>{`${line !== null ? 'Vạch ngang trên biểu đồ là ngân sách mỗi ngày; c' : `Ngày tốn nhất chưa tới ${Math.round((top.total / budget) * 100) || 1}% ngân sách nên vạch ngân sách nằm ngoài biểu đồ. C`}ột đỏ là ngày chạm trần (VEGAS dừng gọi AI tới hết ngày).`}</Note>
    </>
  );
}
