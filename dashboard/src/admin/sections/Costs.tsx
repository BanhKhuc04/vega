import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { api, usd, useLoad } from '../api';
import type { Costs as CostRows } from '../api';
import { Loading, Note, Problem, Rows, Stat, Stats } from '../ui';

/** Chi phí: AI spending of the last 30 days, per day and kind of work, against the daily budget. */
export default function Costs() {
  const { data: c, error } = useLoad(() => api<CostRows>('/api/costs?days=30'));
  if (!c) return <Loading error={error} />;
  const days = new Map<string, { day: string; total: number; parts: string[] }>();
  for (const r of c.rows) {
    const d = days.get(r.day) ?? { day: r.day, total: 0, parts: [] };
    d.total += r.usd;
    d.parts.push(`${r.task} ${usd(r.usd)} (${r.calls})`);
    days.set(r.day, d);
  }
  if (!days.size) return <Note>Không tiêu đồng AI nào trong 30 ngày qua.</Note>;
  const sum = [...days.values()].reduce((a, d) => a + d.total, 0);
  const budget = Math.max(c.budgetUsd, 1e-9);
  return (
    <>
      {error && <Problem error={error} />}
      <Stats>
        <Stat label="30 ngày qua" value={usd(sum)} />
        <Stat label="Ngân sách mỗi ngày" value={usd(c.budgetUsd)} />
      </Stats>
      <Rows
        label="Chi phí theo ngày"
        idKey="day"
        data={[...days.values()]}
        columns={[
          { key: 'day', header: 'Ngày' },
          { key: 'total', header: 'Tổng', renderCell: (d) => usd(d.total) },
          { key: 'bar', header: 'So với ngân sách', renderCell: (d) => <ProgressBar label={`${d.day}: ${Math.round((d.total / budget) * 100)}% ngân sách ngày`} isLabelHidden value={Math.min(d.total, budget)} max={budget} variant={d.total >= budget ? 'error' : 'accent'} /> },
          { key: 'parts', header: 'Theo loại việc', renderCell: (d) => <span className="admin-wrap">{d.parts.join(' · ')}</span> },
        ]}
      />
    </>
  );
}
