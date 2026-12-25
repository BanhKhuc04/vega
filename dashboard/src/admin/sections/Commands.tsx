import { useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Text } from '@astryxdesign/core/Text';
import { SquareTerminal } from 'lucide-react';
import { api, time, usd, useLoad } from '../api';
import type { CommandDetail, CommandRow } from '../api';
import { Ago, Choice, DataTable, Detail, Empty, Facts, Loading, Note, Open, Problem, Rows, Title, useDetail } from '../ui';

const ORIGIN: Record<string, string> = { owner: 'chủ (màn, trang, Telegram)', external: 'nội dung bên ngoài (mail, log, web)', guest: 'khách' };
type Filter = 'all' | 'local' | 'ai';
/** From the command arriving to its answer (brief 0035 T4): "12 ms", "2,4 s", "15 s"; a dash for rows from before it was measured. */
const took = (ms: number | null | undefined) =>
  ms == null ? '—' : ms < 1000 ? `${ms} ms` : ms < 10_000 ? `${(ms / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} s` : `${Math.round(ms / 1000)} s`;

/** Lịch sử lệnh: the latest 500 commands; search, sort, filter local / AI; a row opens its path, tools, AI calls and cost. */
export default function Commands() {
  const { data: list, error } = useLoad(() => api<CommandRow[]>('/api/commands?limit=500'), 30_000);
  const detail = useDetail<CommandRow>();
  const [filter, setFilter] = useState<Filter>('all');
  if (!list) return <Loading error={error} />;
  if (!list.length) return <Empty title="Chưa có lệnh nào" hint="Mọi lệnh nói, gõ hay gửi qua Telegram hiện ở đây." icon={SquareTerminal} />;
  const rows = list.filter((c) => filter === 'all' || (filter === 'ai' ? c.llmCalls > 0 : c.llmCalls === 0));
  const local = list.filter((c) => c.llmCalls === 0).length;
  return (
    <>
      {error && <Problem error={error} />}
      <Note>{`${list.length} lệnh gần nhất, ${Math.round((local / list.length) * 100)}% chạy cục bộ không cần AI.`}</Note>
      <DataTable
        label="Lệnh"
        idKey="id"
        data={rows as (CommandRow & Record<string, unknown>)[]}
        empty="Không có lệnh nào khớp."
        search={(c) => `${c.text} ${c.answer} ${c.path} ${c.origin} ${c.tools.join(' ')}`}
        toolbar={<Choice label="Lọc theo đường đi" value={filter} onChange={setFilter} options={[['all', 'Tất cả'], ['local', 'Cục bộ'], ['ai', 'Có AI']]} />}
        columns={[
          { key: 'ts', header: 'Lúc', sortable: true, renderCell: (c) => time(c.ts) },
          { key: 'text', header: 'Câu lệnh', sortable: true, renderCell: (c) => <Open label={c.text.length > 60 ? `${c.text.slice(0, 60)}…` : c.text} onOpen={() => detail.open(c)} /> },
          { key: 'path', header: 'Đường đi', sortable: true },
          { key: 'llmCalls', header: 'AI', align: 'end', sortable: true },
          { key: 'ms', header: 'Thời gian', align: 'end', sortable: true, renderCell: (c) => took(c.ms) },
          { key: 'answer', header: 'Trả lời', renderCell: (c) => <span className="admin-wrap"><Text type="body" maxLines={2}>{c.answer}</Text></span> },
        ]}
      />
      <Note>"AI" là số lần gọi AI của một lệnh; 0 là chạy cục bộ. "Thời gian" tính từ lúc bộ não nhận lệnh tới lúc trả lời. Bấm câu lệnh để xem chi tiết.</Note>
      <Detail title="Chi tiết lệnh" isOpen={detail.isOpen} onClose={detail.close}>
        {detail.item && <CommandInfo key={detail.item.id} row={detail.item} />}
      </Detail>
    </>
  );
}

function CommandInfo({ row }: { row: CommandRow }) {
  const [d, setD] = useState<CommandDetail | null>(null);
  useEffect(() => {
    api<CommandDetail>(`/api/command?id=${encodeURIComponent(row.id)}`).then(setD, () => {});
  }, [row.id]);
  const cost = d?.usage.reduce((a, u) => a + u.usd, 0) ?? 0;
  return (
    <>
      <Text type="large" weight="semibold">{`"${row.text}"`}</Text>
      <div className="admin-row">
        <Badge label={row.llmCalls ? `${row.llmCalls} lần gọi AI` : 'cục bộ, không AI'} variant={row.llmCalls ? 'info' : 'success'} />
        <Badge label={row.path} variant="neutral" />
      </div>
      <Facts
        items={[
          ['Lúc', <span key="t">{`${time(row.ts)} · `}<Ago ms={row.ts} /></span>],
          ['Từ', ORIGIN[row.origin] ?? row.origin],
          ['Đường đi', row.path],
          ['Công cụ đã gọi', row.tools.length ? <span key="tools" className="admin-row">{row.tools.map((t) => <Badge key={t} label={t} variant="neutral" />)}</span> : 'không'],
          ['Chi phí', d ? (d.usage.length ? usd(cost) : '$0 (không gọi AI)') : '…'],
          ['Thời gian xử lý', row.ms != null ? took(row.ms) : 'không ghi (lệnh cũ, trước khi bộ não đo)'],
          ['Mã', <code key="id">{row.id}</code>],
        ]}
      />
      <Title>Câu trả lời</Title>
      <Text type="body" as="p">
        {row.answer || '(không có)'}
      </Text>
      {d && d.usage.length > 0 && (
        <>
          <Title>Các lần gọi AI</Title>
          <Rows
            label="Các lần gọi AI"
            idKey="ts"
            data={d.usage as (CommandDetail['usage'][number] & Record<string, unknown>)[]}
            columns={[
              { key: 'task', header: 'Việc' },
              { key: 'model', header: 'Model', renderCell: (u) => `${u.provider} · ${u.model}` },
              { key: 'tokens', header: 'Token vào/ra', align: 'end', renderCell: (u) => `${u.tokensIn} / ${u.tokensOut}` },
              { key: 'usd', header: 'Chi phí', align: 'end', renderCell: (u) => usd(u.usd) },
            ]}
          />
        </>
      )}
    </>
  );
}
