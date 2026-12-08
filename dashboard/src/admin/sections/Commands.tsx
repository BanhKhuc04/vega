import { useState } from 'react';
import { TextInput } from '@astryxdesign/core/TextInput';
import { api, time, useLoad } from '../api';
import type { CommandRow } from '../api';
import { Loading, Note, Problem, Rows } from '../ui';

/** Lệnh: the latest 500 commands, filtered as you type. */
export default function Commands() {
  const { data: list, error } = useLoad(() => api<CommandRow[]>('/api/commands?limit=500'));
  const [q, setQ] = useState('');
  if (!list) return <Loading error={error} />;
  const f = q.trim().toLowerCase();
  const rows = list.filter((c) => !f || `${c.text} ${c.answer} ${c.path} ${c.origin}`.toLowerCase().includes(f));
  return (
    <>
      {error && <Problem error={error} />}
      <TextInput type="search" label="Lọc lệnh" isLabelHidden placeholder="Lọc: câu lệnh, câu trả lời, đường đi" value={q} onChange={setQ} hasClear width="min(100%, 360px)" />
      <Rows
        label="Lệnh"
        idKey="id"
        data={rows as (CommandRow & Record<string, unknown>)[]}
        empty="Không có lệnh nào khớp."
        columns={[
          { key: 'ts', header: 'Lúc', renderCell: (c) => time(c.ts) },
          { key: 'text', header: 'Câu lệnh' },
          { key: 'path', header: 'Đường đi' },
          { key: 'llmCalls', header: 'AI', align: 'end' },
          { key: 'answer', header: 'Trả lời', renderCell: (c) => <span className="admin-wrap">{c.answer}</span> },
        ]}
      />
      <Note>{`${list.length} lệnh gần nhất. "AI" là số lần gọi AI của một lệnh; 0 là chạy cục bộ.`}</Note>
    </>
  );
}
