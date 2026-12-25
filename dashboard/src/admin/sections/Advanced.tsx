import { Badge } from '@astryxdesign/core/Badge';
import { TECH_GROUPS } from '../labels';
import type { PageProps } from '../sections';
import { Loading, Note, Problem, Rows, Title } from '../ui';
import { SettingList, useSettings } from './Settings';

/** Giới hạn và khoá: the settings one rarely touches, and which keys are set. */
export default function Advanced({ answers }: PageProps) {
  const { data, error, save } = useSettings(answers);
  if (!data) return <Loading error={error} />;
  return (
    <>
      {error && <Problem error={error} />}
      {data.warnings.map((w) => (
        <Problem key={w} error={`Lúc khởi động bỏ qua: ${w}`} />
      ))}
      <SettingList data={data} save={save} groups={TECH_GROUPS} />
      <Title>Khoá bí mật</Title>
      <Rows
        label="Khoá bí mật"
        idKey="key"
        data={data.secrets}
        columns={[
          { key: 'key', header: 'Khoá', renderCell: (r) => <code>{r.key}</code> },
          { key: 'set', header: 'Trạng thái', renderCell: (r) => <Badge label={r.set ? 'đã đặt' : 'chưa đặt'} variant={r.set ? 'success' : 'neutral'} /> },
        ]}
      />
      <Note>Em không bao giờ hiện hay nhận giá trị của khoá ở đây. Đổi trong infra/pi/brain.env trên Pi rồi khởi động lại bộ não. Giá trị sếp đặt ở Cài đặt đè lên brain.env và có trong bản sao lưu; "Về mặc định" bỏ giá trị đó.</Note>
    </>
  );
}
