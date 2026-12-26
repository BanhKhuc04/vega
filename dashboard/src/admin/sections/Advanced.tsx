import { SECRET, TECH_GROUPS } from '../labels';
import type { PageProps } from '../sections';
import { Loading, Note, Problem } from '../ui';
import { Setting, SettingList, useSettings } from './Settings';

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
      <section aria-label="Khoá bí mật" className="setting-list">
        <h2>Khoá bí mật</h2>
        <ul>
          {data.secrets.map((s) => (
            <li key={s.key}>
              <Setting label={SECRET[s.key] ?? 'AI trên mạng'} hint={s.key} name={s.key}>
                <span className={s.set ? undefined : 'dim'}>{s.set ? 'Đã đặt' : 'Chưa đặt'}</span>
              </Setting>
            </li>
          ))}
        </ul>
      </section>
      <Note>Em không bao giờ hiện hay nhận khoá ở đây. Sếp đặt khoá trong infra/pi/brain.env trên Pi, rồi khởi động lại bộ não. Số sếp đổi ở Cài đặt được dùng trước số trong file đó; "Về mặc định" thì bỏ đi.</Note>
    </>
  );
}
