import { Button } from '@astryxdesign/core/Button';
import { api, time, useCommand, useLoad } from '../api';
import type { Reminder } from '../api';
import { Loading, Note, Problem, Rows } from '../ui';

/** Nhắc: reminders waiting; "Huỷ" sends "huỷ nhắc <id>". */
export default function Reminders() {
  const { data: list, error, reload } = useLoad(() => api<Reminder[]>('/api/reminders'));
  const command = useCommand(reload);
  if (!list) return <Loading error={error} />;
  if (!list.length) return <Note>Không có lời nhắc nào đang chờ. Nói "nhắc tôi 3 giờ chiều gọi mẹ" để thêm.</Note>;
  return (
    <>
      {error && <Problem error={error} />}
      <Rows
        label="Lời nhắc"
        idKey="id"
        data={list as (Reminder & Record<string, unknown>)[]}
        columns={[
          { key: 'id', header: '#' },
          { key: 'at', header: 'Lúc', renderCell: (r) => time(r.at) },
          { key: 'text', header: 'Việc' },
          { key: 'cancel', header: '', renderCell: (r) => <Button label="Huỷ" size="sm" variant="secondary" clickAction={() => command(`huỷ nhắc ${r.id}`)} /> },
        ]}
      />
    </>
  );
}
