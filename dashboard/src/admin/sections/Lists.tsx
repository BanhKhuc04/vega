import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { api, time, useCommand, useLoad } from '../api';
import type { Lists as ListData, Reminder } from '../api';
import { Choice, Loading, Note, Problem, Rows, Title } from '../ui';

/**
 * Danh sách & nhắc (brief 0034 S3): the shopping and to-do lists, reminders, timers and alarms. Every change is a command,
 * the same words as saying it, so it goes through the local router like a spoken one.
 */
const LISTS = [
  { key: 'shop', title: 'Mua sắm', add: (t: string) => `thêm ${t} vào danh sách mua sắm`, done: (t: string) => `xoá ${t} khỏi danh sách mua sắm`, doneLabel: 'Đã mua', item: 'Món', empty: 'Danh sách mua sắm đang trống.' },
  { key: 'todo', title: 'Việc cần làm', add: (t: string) => `thêm việc: ${t}`, done: (t: string) => `xoá việc ${t}`, doneLabel: 'Xong', item: 'Việc', empty: 'Không còn việc nào.' },
] as const;
const KINDS = {
  remind: { label: 'Nhắc', prefix: 'nhắc tôi', placeholder: '3 giờ chiều gọi mẹ' },
  timer: { label: 'Hẹn giờ', prefix: 'hẹn giờ', placeholder: '10 phút luộc trứng' },
  alarm: { label: 'Báo thức', prefix: 'báo thức', placeholder: '6 giờ 30 mỗi ngày' },
} as const;

function Adder({ label, placeholder, send }: { label: string; placeholder: string; send: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const go = async () => {
    if (!text.trim()) return;
    await send(text.trim());
    setText('');
  };
  return (
    <form
      className="admin-row"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <TextInput label={label} value={text} onChange={setText} placeholder={placeholder} width="min(100%, 320px)" />
      <Button label="Thêm" type="submit" isDisabled={!text.trim()} />
    </form>
  );
}

export default function Lists() {
  const { data, error, reload } = useLoad(() => Promise.all([api<ListData>('/api/lists'), api<Reminder[]>('/api/reminders')]));
  const command = useCommand(reload);
  const [kind, setKind] = useState<keyof typeof KINDS>('remind');
  if (!data) return <Loading error={error} />;
  const [lists, reminders] = data;
  return (
    <>
      {error && <Problem error={error} />}
      {LISTS.map((l) => (
        <section key={l.key} className="admin-section">
          <Title>{`${l.title} (${lists[l.key].length})`}</Title>
          <Rows
            label={l.title}
            idKey="id"
            data={lists[l.key]}
            empty={l.empty}
            columns={[
              { key: 'text', header: l.item, renderCell: (i) => <span className="admin-wrap">{i.text}</span> },
              { key: 'done', header: '', renderCell: (i) => <Button label={l.doneLabel} size="sm" variant="secondary" clickAction={() => command(l.done(i.text))} /> },
            ]}
          />
          <Adder label={`Thêm vào ${l.title.toLowerCase()}`} placeholder={l.key === 'shop' ? 'sữa, trứng' : 'gọi thợ sửa máy giặt'} send={(t) => command(l.add(t))} />
        </section>
      ))}

      <Title>Nhắc, hẹn giờ, báo thức</Title>
      <Rows
        label="Lời nhắc"
        idKey="id"
        data={reminders as (Reminder & Record<string, unknown>)[]}
        empty="Không có lời nhắc, hẹn giờ hay báo thức nào đang chờ."
        columns={[
          { key: 'at', header: 'Lúc', renderCell: (r) => `${time(r.at)}${r.daily ? ' · mỗi ngày' : ''}` },
          { key: 'text', header: 'Việc', renderCell: (r) => <span className="admin-wrap">{r.text}</span> },
          { key: 'cancel', header: '', renderCell: (r) => <Button label="Huỷ" size="sm" variant="secondary" clickAction={() => command(`huỷ nhắc ${r.id}`)} /> },
        ]}
      />
      <Choice label="Loại" value={kind} onChange={setKind} options={Object.entries(KINDS).map(([k, x]) => [k as keyof typeof KINDS, x.label])} />
      <Adder key={kind} label={`${KINDS[kind].label}: lúc nào, việc gì`} placeholder={KINDS[kind].placeholder} send={(t) => command(`${KINDS[kind].prefix} ${t}`)} />
      <Note>{`Gửi "${KINDS[kind].prefix} …" như khi bạn nói; câu trả lời của VEGAS hiện ở góc màn.`}</Note>
    </>
  );
}
