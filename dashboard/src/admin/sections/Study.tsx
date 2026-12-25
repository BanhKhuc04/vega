import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { api, useCommand, useLoad } from '../api';
import type { StudyData } from '../api';
import { Loading, Note, Problem, Rows, Stat, Stats, Title } from '../ui';

/**
 * Học & chi tiêu (brief 0047 D9): deadlines, the timetable and spending, read only. A change is a sentence sent as a
 * command, the same words as saying it; the full UI is the planned PC app.
 */
const WEEKDAY = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
const vnd = (n: number) => `${n.toLocaleString('vi-VN')} đ`;
const dmy = (day: string) => `${WEEKDAY[new Date(`${day}T00:00`).getDay()]} ${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}`;

export default function Study() {
  const { data, error, reload } = useLoad(() => api<StudyData>('/api/study'));
  const command = useCommand(reload);
  const [text, setText] = useState('');
  if (!data) return <Loading error={error} />;
  const send = async () => {
    if (!text.trim()) return;
    await command(text.trim());
    setText('');
  };
  return (
    <>
      {error && <Problem error={error} />}
      <form
        className="admin-row"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <TextInput label="Nói với VEGAS" value={text} onChange={setText} placeholder="thứ sáu nộp báo cáo lab · ăn trưa 35k" width="min(100%, 420px)" />
        <Button label="Gửi" type="submit" isDisabled={!text.trim()} />
      </form>
      <Note>Câu gửi như khi nói: "hạn đồ án 15/1", "thứ 3 tiết 1-3 Giải tích phòng D9", "đổ xăng 50 nghìn", "đã nộp báo cáo lab", "xoá khoản vừa rồi".</Note>

      <Title>{`Hạn sắp tới (${data.deadlines.length})`}</Title>
      <Rows
        label="Hạn nộp"
        idKey="id"
        data={data.deadlines}
        empty="Không có hạn nào."
        columns={[
          { key: 'day', header: 'Ngày', renderCell: (d) => dmy(d.day) },
          { key: 'title', header: 'Việc', renderCell: (d) => <span className="admin-wrap">{d.title}</span> },
          { key: 'done', header: '', renderCell: (d) => <Button label="Xong" size="sm" variant="secondary" clickAction={() => command(`xoá hạn ${d.id}`)} /> },
        ]}
      />

      <Title>{`Thời khoá biểu (${data.classes.length} lớp)`}</Title>
      <Rows
        label="Thời khoá biểu"
        idKey="id"
        data={data.classes}
        empty="Chưa có lớp nào."
        columns={[
          { key: 'weekday', header: 'Thứ', renderCell: (k) => WEEKDAY[k.weekday] },
          { key: 'start', header: 'Giờ', renderCell: (k) => `${hm(k.start)}–${hm(k.end)}${k.periods ? ` (tiết ${k.periods})` : ''}` },
          { key: 'subject', header: 'Môn', renderCell: (k) => <span className="admin-wrap">{k.subject}</span> },
          { key: 'room', header: 'Phòng', renderCell: (k) => k.room ?? '—' },
          { key: 'weeks', header: 'Tuần học', renderCell: (k) => (k.weeks ? `${k.weeks.length} tuần, từ tuần ${dmy(k.weeks[0]!)} đến tuần ${dmy(k.weeks.at(-1)!)}` : 'Mọi tuần') },
        ]}
      />

      <Title>Chi tiêu tháng này</Title>
      <Stats>
        <Stat label="Tổng" value={vnd(data.month.total)} />
        {data.month.byCategory.map((c) => (
          <Stat key={c.category} label={c.category} value={vnd(c.total)} sub={`${c.n} lần`} />
        ))}
      </Stats>
      <Rows
        label="Khoản chi gần nhất"
        idKey="id"
        data={data.spends}
        empty="Chưa ghi khoản chi nào."
        columns={[
          { key: 'ts', header: 'Lúc', renderCell: (s) => new Date(s.ts).toLocaleString('vi-VN', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) },
          { key: 'note', header: 'Khoản', renderCell: (s) => <span className="admin-wrap">{s.note}</span> },
          { key: 'category', header: 'Loại', renderCell: (s) => s.category },
          { key: 'amount', header: 'Tiền', renderCell: (s) => vnd(s.amount) },
        ]}
      />
    </>
  );
}
