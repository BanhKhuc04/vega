import { useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { pixel, proportional } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { SquareTerminal } from 'lucide-react';
import { api, time, usd, useLoad } from '../api';
import type { CommandDetail, CommandRow } from '../api';
import { TASK } from '../labels';
import { Ago, Choice, DataTable, Detail, Empty, Facts, Loading, Note, Open, Problem, Rows, Title, useDetail } from '../ui';

const ORIGIN: Record<string, string> = { owner: 'sếp', external: 'nội dung bên ngoài (thư, trang web)', guest: 'khách' };
/** How the brain did it (Path in brain/src/agent.ts). */
const PATH: Record<string, string> = { local: 'Không cần AI', llm: 'Nhờ AI', no_llm: 'Không có AI để hỏi', offline: 'Mất mạng', error: 'Lỗi', budget: 'Hết tiền AI', rejected: 'Quá nhiều lệnh', confirm: 'Hỏi lại sếp', confirmed: 'Sếp đã đồng ý', cancelled: 'Đã huỷ' };
const how = (c: CommandRow) => PATH[c.path] ?? c.path;
type Filter = 'all' | 'local' | 'ai';
/** From the command arriving to its answer (brief 0035 T4): "12 ms", "2,4 s", "15 s"; a dash for rows from before it was measured. */
const took = (ms: number | null | undefined) =>
  ms == null ? '—' : ms < 1000 ? `${ms} ms` : ms < 10_000 ? `${(ms / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} s` : `${Math.round(ms / 1000)} s`;

/** Lịch sử lệnh: the latest 500 commands; search, sort, filter with or without AI; a row opens its path, tools, AI calls and cost. */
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
      <Note>{`${list.length} lệnh gần nhất, ${Math.round((local / list.length) * 100)}% không cần AI. Bấm một câu để xem cả câu trả lời và chi phí.`}</Note>
      <DataTable
        label="Lệnh"
        idKey="id"
        data={rows as (CommandRow & Record<string, unknown>)[]}
        empty="Không có lệnh nào khớp."
        search={(c) => `${c.text} ${c.answer} ${how(c)} ${c.tools.join(' ')}`}
        toolbar={<Choice label="Lọc theo cách làm" value={filter} onChange={setFilter} options={[['all', 'Tất cả'], ['local', 'Không cần AI'], ['ai', 'Có AI']]} />}
        phone={['ts', 'text']}
        columns={[
          { key: 'ts', header: 'Lúc', sortable: true, width: pixel(112), renderCell: (c) => time(c.ts) },
          { key: 'text', header: 'Sếp nói', sortable: true, width: proportional(2), renderCell: (c) => <Open label={c.text.length > 160 ? `${c.text.slice(0, 160)}…` : c.text} onOpen={() => detail.open(c)} /> },
          { key: 'answer', header: 'Em trả lời', width: proportional(3), renderCell: (c) => <span className="admin-wrap"><Text type="body" maxLines={2}>{c.answer}</Text></span> },
          { key: 'path', header: 'Cách làm', sortable: true, width: pixel(136), renderCell: how },
          { key: 'ms', header: 'Mất', align: 'end', sortable: true, width: pixel(92), renderCell: (c) => took(c.ms) },
        ]}
      />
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
      <Facts
        items={[
          ['Lúc', <span key="t">{`${time(row.ts)} · `}<Ago ms={row.ts} /></span>],
          ['Từ', ORIGIN[row.origin] ?? row.origin],
          ['Cách làm', `${how(row)}${row.llmCalls ? `, ${row.llmCalls} lần gọi` : ''}`],
          ['Công cụ đã gọi', row.tools.length ? <span key="tools" className="admin-row">{row.tools.map((t) => <Badge key={t} label={t} variant="neutral" />)}</span> : 'không'],
          ['Chi phí', d ? (d.usage.length ? usd(cost) : '$0 (không gọi AI)') : '…'],
          ['Thời gian xử lý', row.ms != null ? took(row.ms) : 'không ghi'],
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
              { key: 'task', header: 'Việc', renderCell: (u) => TASK[u.task] ?? u.task },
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
