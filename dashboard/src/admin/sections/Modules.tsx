import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Switch } from '@astryxdesign/core/Switch';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import { ago, api, errorText, put, useLoad } from '../api';
import type { Access, ModuleRow } from '../api';
import { MODULE } from '../labels';
import { Loading, Note, Problem, RestartBrain, Rows, Title, useDraft } from '../ui';

const STATE: Record<ModuleRow['state'], [string, 'success' | 'neutral' | 'warning' | 'error']> = { on: ['bật', 'success'], off: ['tắt', 'neutral'], missing: ['thiếu cấu hình', 'warning'], error: ['lỗi', 'error'] };
const GROUPS: [string, (m: ModuleRow) => boolean][] = [
  ['Dịch vụ', (m) => m.switchable],
  ['Phần cứng và camera', (m) => !m.switchable],
];

/** Module: each optional feature on, off, missing what it needs or in error; switch it, set what is not secret (brief 0034 S6, M1–M4). */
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
  const toggle = (m: ModuleRow, on: boolean) => send({ id: m.id, enabled: on }, `${name(m)}: ${on ? 'đã bật' : 'đã tắt'}${m.live ? '.' : ', áp dụng khi khởi động lại vega-brain.'}`);
  const setConfig = (m: ModuleRow, key: string, value: string | null) => send({ id: m.id, key, value }, value === null ? `${key}: bỏ giá trị của trang.` : `${key}: đã lưu, áp dụng khi khởi động lại vega-brain.`);
  const pending = data.filter((m) => m.restart || m.config.some((c) => c.saved !== null && c.saved !== c.value));
  return (
    <>
      {error && <Problem error={error} />}
      <RestartBrain waiting={pending.map(name)} />
      {GROUPS.map(([title, pick]) => (
        <section key={title}>
          <Title>{title}</Title>
          <div className="admin-grid-cards admin-grid-wide">
            {data.filter(pick).map((m) => (
              <Item key={`${m.id}:${m.config.map((c) => c.saved).join()}`} m={m} toggle={toggle} setConfig={setConfig} />
            ))}
          </div>
        </section>
      ))}
      {access && <InUse a={access} />}
      <Note>Bí mật (khoá API, token) không bao giờ hiện hay nhận ở đây: thêm vào infra/pi/brain.env trên Pi rồi khởi động lại vega-brain. Tắt một module không xoá khoá của nó. Mọi lần bật tắt ghi vào Nhật ký. Nội dung bên ngoài (mail, log, trang web) không bao giờ kích hoạt được hành động.</Note>
    </>
  );
}

const name = (m: ModuleRow) => MODULE[m.id]?.label ?? m.id;

/** What VEGAS uses beyond the module cards: the AI per task, speech to text, the camera, the phone (was Quyền truy cập). */
function InUse({ a }: { a: Access }) {
  const rows = [
    ['AI', Object.entries(a.ai).map(([k, v]) => `${k}: ${v ?? 'tắt'}`).join(' · ')],
    ['Giọng nói thành chữ', a.speechToText ?? 'chỉ trình duyệt'],
    ['Google', a.google ? a.google.join(', ') : 'chưa kết nối'],
    ['GitHub', a.github ? `chỉ đọc Actions: ${a.github.join(', ')}` : 'chưa kết nối'],
    ['Camera', a.cameraLastUsed ? `chụp lần cuối ${ago(a.cameraLastUsed)}` : 'chưa chụp lần nào'],
    ['Vị trí điện thoại', a.phone ? `${a.phone.device}, điểm cuối ${ago(a.phone.updated)} (chỉ giữ điểm mới nhất)` : 'không có điện thoại'],
  ].map(([what, v]) => ({ what: what!, v: v! }));
  return (
    <section>
      <Title>Đang dùng</Title>
      <Rows label="Đang dùng" idKey="what" data={rows} columns={[{ key: 'what', header: 'Cái gì' }, { key: 'v', header: 'Quyền', renderCell: (r) => <span className="admin-wrap">{r.v}</span> }]} />
    </section>
  );
}

/** One module: state, why, its switch, what it needs, and its non-secret settings. */
function Item({ m, toggle, setConfig }: { m: ModuleRow; toggle: (m: ModuleRow, on: boolean) => Promise<void>; setConfig: (m: ModuleRow, key: string, value: string | null) => Promise<void> }) {
  const [label, tone] = STATE[m.state];
  const missing = m.secrets.filter((s) => !s.set);
  return (
    <Card padding={3}>
      <VStack gap={2}>
        <div className="admin-row admin-between" data-module={m.id}>
          <Text type="body" weight="semibold">
            {name(m)}
          </Text>
          <span className="admin-row">
            <Badge label={label} variant={tone} />
            {m.switchable && <Switch label={`Bật ${name(m)}`} isLabelHidden value={m.enabled} isDisabled={m.state === 'missing'} changeAction={(v) => toggle(m, v)} />}
          </span>
        </div>
        <Text type="supporting">{`${MODULE[m.id]?.hint ?? ''} Brief ${m.brief}.`}</Text>
        {m.why && <Text type="supporting">{m.state === 'missing' ? `Thiếu: ${m.why}` : m.why}</Text>}
        {m.hardware && <Text type="supporting">{`${m.hardware.online}/${m.hardware.total} board online`}</Text>}
        {m.switchable && <Text type="supporting">{m.live ? 'Bật tắt áp dụng ngay.' : 'Bật tắt áp dụng khi khởi động lại vega-brain.'}</Text>}
        {m.restart && <Note>{`Đang chạy ${m.enabled ? 'tắt' : 'bật'}; khởi động lại vega-brain để áp dụng.`}</Note>}
        {m.secrets.length > 0 && (
          <span className="admin-row">
            {m.secrets.map((s) => (
              <Badge key={s.key} label={`${s.key}: ${s.set ? 'đã đặt' : 'chưa đặt'}`} variant={s.set ? 'success' : 'neutral'} />
            ))}
          </span>
        )}
        {missing.length > 0 && <pre className="admin-pre">{missing.map((s) => `${s.key}=…`).join('\n')}</pre>}
        {m.config.map((c) => (
          <Field key={c.key} c={c} save={(v) => setConfig(m, c.key, v)} />
        ))}
      </VStack>
    </Card>
  );
}

/** A non-secret setting: what runs, what the page saved, and a field to change it. */
function Field({ c, save }: { c: ModuleRow['config'][number]; save: (v: string | null) => Promise<void> }) {
  const [draft, setDraft, latest] = useDraft(c.saved ?? c.value ?? '');
  const current = c.saved ?? c.value ?? '';
  return (
    <VStack gap={1}>
      <div className="admin-row" data-config={c.key}>
        <TextInput label={c.key} value={draft} onChange={setDraft} width={220} />
        <Button label="Lưu" size="sm" variant={draft !== current ? 'primary' : 'secondary'} clickAction={() => (latest.current.trim() && latest.current !== current ? save(latest.current) : undefined)} />
        {c.saved !== null && <Button label="Về brain.env" size="sm" variant="ghost" clickAction={() => save(null)} />}
      </div>
      {c.saved !== null && c.saved !== c.value && <Text type="supporting">{`Đang chạy: ${c.value ?? 'chưa đặt'}; khởi động lại vega-brain để dùng ${c.saved}.`}</Text>}
    </VStack>
  );
}
