import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { ago, api, errorText, put, useLoad } from '../api';
import type { Access, ModuleRow } from '../api';
import { CONFIG, MODULE, TASK } from '../labels';
import { Loading, Note, Problem, RestartBrain, useDraft } from '../ui';
import { Setting } from './Settings';

const WORD: Record<ModuleRow['state'], string> = { on: 'Đang chạy', off: 'Đang tắt', missing: 'Chưa dùng', error: 'Có lỗi' };
const GROUPS: [string, (m: ModuleRow) => boolean][] = [
  ['Dịch vụ', (m) => m.switchable],
  ['Phần cứng và camera', (m) => !m.switchable],
];

const name = (m: ModuleRow) => MODULE[m.id]?.label ?? m.id;
/** What the owner should know about its state, beyond on and off. */
function why(m: ModuleRow): string {
  if (m.hardware) return m.hardware.total ? `${m.hardware.online} trong ${m.hardware.total} board đang nối.` : 'Chưa nối board nào.';
  if (m.state === 'missing') {
    const keys = m.secrets.filter((s) => !s.set).map((s) => s.key);
    return keys.length ? `Thiếu khoá ${keys.join(', ')}.` : 'Chưa cài đặt.';
  }
  return m.restart ? `Vẫn đang ${m.enabled ? 'tắt' : 'chạy'} tới khi khởi động lại bộ não.` : m.why ? `${m.why}.` : '';
}

/** Tính năng: each optional feature on, off, missing what it needs or in error; switch it, set what is not secret (brief 0034 S6, M1–M4). */
export default function Modules() {
  const { data: loaded, error, reload } = useLoad(() => Promise.all([api<ModuleRow[]>('/api/modules'), api<Access>('/api/access').catch(() => null)]), 30_000);
  const toast = useToast();
  if (!loaded) return <Loading error={error} />;
  const [data, access] = loaded;
  const send = async (body: object, done: string) => {
    try {
      await put<ModuleRow>('/api/modules', body);
      toast({ body: done });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
    reload();
  };
  const toggle = (m: ModuleRow, on: boolean) => send({ id: m.id, enabled: on }, `${name(m)}: ${on ? 'đã bật' : 'đã tắt'}${m.live ? '.' : ', em dùng sau khi khởi động lại bộ não.'}`);
  const setConfig = (m: ModuleRow, key: string, value: string | null) => send({ id: m.id, key, value }, `${CONFIG[key]?.label ?? key}: ${value === null ? 'đã về mặc định' : 'đã lưu'}, em dùng sau khi khởi động lại bộ não.`);
  const pending = data.filter((m) => m.restart || m.config.some((c) => c.saved !== null && c.saved !== c.value));
  return (
    <>
      {error && <Problem error={error} />}
      <RestartBrain waiting={pending.map(name)} />
      {GROUPS.map(([title, pick]) => (
        <section key={title} aria-label={title} className="setting-list">
          <h2>{title}</h2>
          <ul>
            {data.filter(pick).flatMap((m) => [
              <li key={m.id}>
                <Setting label={name(m)} hint={[MODULE[m.id]?.hint, why(m)].filter(Boolean).join(' ')} name={m.id}>
                  {m.switchable && m.state !== 'missing' ? <Switch label={`Bật ${name(m)}`} isLabelHidden value={m.enabled} changeAction={(v) => toggle(m, v)} /> : <span className={m.state === 'on' ? undefined : 'dim'}>{WORD[m.state]}</span>}
                </Setting>
              </li>,
              ...m.config.map((c) => (
                <li key={`${c.key}:${c.saved}`}>
                  <Field c={c} save={(v) => setConfig(m, c.key, v)} />
                </li>
              )),
            ])}
          </ul>
        </section>
      ))}
      {access && <InUse a={access} />}
      <Note>
        Khoá không bao giờ hiện hay nhận ở đây: sếp đặt trên Pi, danh sách ở <a href="#cai-dat/advanced">Giới hạn và khoá</a>. Tắt một tính năng không xoá khoá của nó.
      </Note>
    </>
  );
}

/** What VEGAS uses beyond the features above: the AI per task, speech to text, the camera, the phone (was Quyền truy cập). */
function InUse({ a }: { a: Access }) {
  const models = new Map<string, string[]>();
  for (const [task, model] of Object.entries(a.ai)) if (model) models.set(model, [...(models.get(model) ?? []), TASK[task] ?? task]);
  const rows: [what: string, hint: string, value: string][] = [
    ...(models.size ? [...models].map(([model, tasks]): [string, string, string] => ['AI', `Để ${tasks.join(', ')}.`, model]) : ([['AI', '', 'Đang tắt']] as [string, string, string][])),
    ['Giọng nói thành chữ', a.speechToText?.startsWith('pc ') ? 'Chạy trên máy tính của sếp.' : '', a.speechToText?.replace(/^pc /, '') ?? 'Trình duyệt tự làm'],
    ['Camera', 'Lần cuối em nhìn qua camera.', a.cameraLastUsed ? ago(a.cameraLastUsed) : 'Chưa lần nào'],
    ['Vị trí điện thoại', 'Em chỉ giữ điểm mới nhất.', a.phone ? ago(a.phone.updated) : 'Chưa có'],
  ];
  return (
    <section aria-label="Đang dùng" className="setting-list">
      <h2>Đang dùng</h2>
      <ul>
        {rows.map(([what, hint, value]) => (
          <li key={what + value}>
            <Setting label={what} hint={hint}>
              <span>{value}</span>
            </Setting>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A non-secret setting: what runs, what the page saved, and a field to change it. */
function Field({ c, save }: { c: ModuleRow['config'][number]; save: (v: string | null) => Promise<void> }) {
  const current = c.saved ?? c.value ?? '';
  const [draft, setDraft, latest] = useDraft(current);
  const label = CONFIG[c.key]?.label ?? c.key;
  const waits = c.saved !== null && c.saved !== c.value && `Đang chạy với ${c.value ?? 'chưa đặt'} tới khi khởi động lại bộ não.`;
  return (
    <Setting label={label} hint={[CONFIG[c.key]?.hint, waits].filter(Boolean).join(' ')} name={c.key}>
      {c.saved !== null && <Button label="Về mặc định" size="sm" variant="ghost" clickAction={() => save(null)} />}
      <TextInput label={label} isLabelHidden value={draft} onChange={setDraft} width={220} />
      <Button label="Lưu" size="sm" variant={draft !== current ? 'primary' : 'secondary'} clickAction={() => (latest.current.trim() && latest.current !== current ? save(latest.current) : undefined)} />
    </Setting>
  );
}
