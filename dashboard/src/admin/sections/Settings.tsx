import { useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import { api, errorText, put, useLoad } from '../api';
import type { SettingRow, SettingsInfo } from '../api';
import { OPTION, SETTING } from '../labels';
import { Choice, Clock, Loading, Note, Problem, Rows, Title } from '../ui';

const GROUPS: [string, string[]][] = [
  ['AI và chi phí', ['BUDGET_USD_DAY', 'TASK_MAX_USD']],
  ['Lệnh và xác nhận', ['RATE_LIMIT_PER_MIN', 'CONFIRM_TTL_S']],
  ['Hằng ngày', ['BRIEFING_AT', 'DOOR_ALARM']],
  ['Tính cách', ['MOOD', 'MEMORY_SUGGEST']],
  ['Giọng và ngôn ngữ', ['VEGA_LANG', 'TTS_VOICE_VI', 'TTS_VOICE_EN']],
];
const SOURCE: Record<SettingRow['source'], [string, 'neutral' | 'info' | 'warning']> = { default: ['mặc định', 'neutral'], env: ['brain.env', 'info'], page: ['sửa trên trang', 'warning'] };

/** Cài đặt: the brain settings the page may change (brief 0034 S4, C1–C4); secrets only as set or not. */
export default function Settings() {
  const { data, error, reload } = useLoad(() => api<SettingsInfo>('/api/settings'));
  const toast = useToast();
  if (!data) return <Loading error={error} />;
  const save = async (key: string, value: unknown) => {
    try {
      const r = await put<SettingRow>('/api/settings', { key, value });
      const name = SETTING[key]?.label ?? key;
      toast({ body: value === null ? `${name}: về giá trị của brain.env.` : r.live ? `${name}: đã lưu, áp dụng ngay.` : `${name}: đã lưu. Khởi động lại vega-brain để áp dụng.` });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
    reload();
  };
  const by = new Map(data.settings.map((s) => [s.key, s]));
  return (
    <>
      {error && <Problem error={error} />}
      {data.warnings.map((w) => (
        <Problem key={w} error={`Lúc khởi động bỏ qua: ${w}`} />
      ))}
      <Note>Giá trị lưu ở đây đè lên brain.env và nằm trong cơ sở dữ liệu (có trong backup). "Về brain.env" bỏ giá trị của trang. Mọi thay đổi ghi vào Nhật ký.</Note>
      {GROUPS.map(([title, keys]) => (
        <section key={title}>
          <Title>{title}</Title>
          <div className="admin-grid-cards admin-grid-wide">
            {keys.map((k) => by.get(k)).filter((s): s is SettingRow => !!s).map((s) => (
              // remounts when the saved value changes, so the field shows it
              <Line key={`${s.key}:${JSON.stringify(s.value)}`} s={s} save={save} />
            ))}
          </div>
        </section>
      ))}

      <Title>Bí mật</Title>
      <Rows
        label="Bí mật"
        idKey="key"
        data={data.secrets}
        columns={[
          { key: 'key', header: 'Khoá', renderCell: (r) => <code>{r.key}</code> },
          { key: 'set', header: 'Trạng thái', renderCell: (r) => <Badge label={r.set ? 'đã đặt' : 'chưa đặt'} variant={r.set ? 'success' : 'neutral'} /> },
        ]}
      />
      <Note>Trang không bao giờ hiện hay nhận giá trị bí mật. Đổi trong infra/pi/brain.env trên Pi rồi khởi động lại vega-brain. "Đã đặt" là bộ não đang dùng được khoá đó; đặt mà cấu hình sai thì xem cảnh báo ở đầu trang.</Note>
    </>
  );
}

/** One setting: name, where its value comes from, whether it applies now, and its control. */
function Line({ s, save }: { s: SettingRow; save: (key: string, value: unknown) => Promise<void> }) {
  const [draft, setDraftState] = useState<unknown>(s.value);
  // the click on Lưu runs before React re-renders with the value the field committed on blur: read it from here
  const latest = useRef<unknown>(s.value);
  const setDraft = (v: unknown) => {
    latest.current = v;
    setDraftState(v);
  };
  const meta = SETTING[s.key] ?? { label: s.key, hint: '' };
  const changed = JSON.stringify(draft) !== JSON.stringify(s.value);
  const [src, tone] = SOURCE[s.source];
  const k = s.kind;
  const control =
    k.type === 'bool' ? (
      <Switch label={meta.label} isLabelHidden value={s.value as boolean} changeAction={(v) => save(s.key, v)} />
    ) : k.type === 'number' ? (
      <NumberInput label={meta.label} isLabelHidden value={draft as number} onChange={setDraft} min={k.min} max={k.max} step={k.step} isIntegerOnly={k.step === 1} {...(meta.unit && { units: meta.unit })} width={170} />
    ) : k.type === 'enum' ? (
      <Choice label={meta.label} value={draft as string} options={k.options.map((o) => [o, OPTION[o] ?? o])} onChange={setDraft} />
    ) : k.type === 'time' ? (
      <Clock label={meta.label} isLabelHidden value={draft as string} onChange={setDraft} />
    ) : (
      <TextInput label={meta.label} isLabelHidden value={draft as string} onChange={setDraft} width={260} isDisabled={!!s.off} />
    );
  return (
    <Card padding={3}>
      <VStack gap={2}>
        <div className="admin-row admin-between">
          <Text type="body" weight="semibold">
            {meta.label}
          </Text>
          <span className="admin-row">
            <Badge label={src} variant={tone} />
            <Badge label={s.live ? 'áp dụng ngay' : 'cần khởi động lại'} variant={s.live ? 'success' : 'warning'} />
          </span>
        </div>
        <Text type="supporting">{meta.hint}</Text>
        <div className="admin-row" data-setting={s.key}>
          {control}
          {/* enabled while typing too: a number field commits only on blur or Enter, and clicking here blurs it first */}
          {k.type !== 'bool' && <Button label="Lưu" size="sm" variant={changed ? 'primary' : 'secondary'} isDisabled={!!s.off} clickAction={() => (JSON.stringify(latest.current) !== JSON.stringify(s.value) ? save(s.key, latest.current) : undefined)} />}
          {s.source === 'page' && <Button label="Về brain.env" size="sm" variant="ghost" clickAction={() => save(s.key, null)} />}
        </div>
        {s.off && <Note>{`Chưa dùng: thiếu ${s.off} trong brain.env.`}</Note>}
        {!s.live && JSON.stringify(s.running) !== JSON.stringify(s.value) && <Note>{`Đang chạy với ${OPTION[s.running as string] ?? String(s.running)}; khởi động lại vega-brain để dùng giá trị mới.`}</Note>}
      </VStack>
    </Card>
  );
}
