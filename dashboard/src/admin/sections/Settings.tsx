import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { api, errorText, post, put, useLoad } from '../api';
import type { SettingRow, SettingsInfo } from '../api';
import { useEnrol } from '../../desk/bridge';
import { OPTION, SETTING, SETTING_GROUPS, VOICES_VI } from '../labels';
import type { PageProps } from '../sections';
import { Choice, Clock, Loading, Problem, RestartBrain, useConfirm, useDraft } from '../ui';

const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
type Save = (key: string, value: unknown) => Promise<void>;

/** The brain's settings, asked again after each answer and every 10 s: one changed by voice, on the phone or in another window shows here too. */
export function useSettings(answers: number): { data?: SettingsInfo; error?: string; save: Save } {
  const { reload, ...state } = useLoad(() => api<SettingsInfo>('/api/settings'), 10_000);
  const toast = useToast();
  useEffect(() => void (answers && reload()), [answers]); // reload() only bumps a counter: any copy of it does
  const save: Save = async (key, value) => {
    try {
      const r = await put<SettingRow>('/api/settings', { key, value });
      toast({ body: `${SETTING[key]?.label ?? key}: ${value === null ? 'đã về mặc định.' : r.live ? 'đã lưu.' : 'đã lưu, em dùng sau khi khởi động lại bộ não.'}` });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
    reload();
  };
  return { ...state, save };
}

/** What the check does (GUEST_TOOLS in the brain, and the AI without the owner's data); another microphone, as the Pi 3's, has its own. */
const VOICE_RULE = 'chỉ giọng của sếp mới ra lệnh được, giọng lạ chỉ hỏi được giờ, thời tiết, cảm biến và chuyện chung. Giọng chỉ lưu trên máy tính này.';

/** Cài đặt's first part (brief 0034 S4, C1–C4): what the owner changes. Limits, thresholds and keys are in Giới hạn và khoá. */
export default function Settings({ desk, mic, answers }: PageProps) {
  const { data, error, save } = useSettings(answers);
  const toast = useToast();
  const { dialog, ask } = useConfirm();
  const voice = useEnrol(desk);
  const forget = async () => {
    if (await ask('Xoá giọng của sếp?', 'Em quên giọng sếp, từ đó ai nói em cũng nghe như nhau. Muốn dùng lại thì thu lại từ đầu.', 'Xoá giọng')) desk!.forget!();
  };
  // brief 0043: the PC journal (app names and minutes, 7 days), cleared on request
  const clearJournal = async () => {
    if (!(await ask('Xoá hết nhật ký máy tính?', 'Tên phần mềm và số phút của mọi ngày bị xoá, không lấy lại được. Đang bật thì em vẫn ghi tiếp.', 'Xoá hết'))) return;
    try {
      const r = await post<{ rows: number }>('/api/pc/journal/clear', {});
      toast({ body: `Đã xoá nhật ký máy tính (${r.rows} dòng).` });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
  };
  if (!data) return <Loading error={error} />;
  return (
    <>
      <p className="dim">
        Việc cần làm, hạn và lịch học ở <a href="#hom-nay">Hôm nay</a>. Phần nào đang chạy ở <a href="#he-thong">Hệ thống</a>.
      </p>
      {error && <Problem error={error} />}
      <SettingList
        data={data}
        save={save}
        groups={SETTING_GROUPS}
        before={{
          TTS_VOICE_VI: [
            <Setting key="mic" label="Nghe sếp nói" hint={desk ? 'Tắt thì em không nghe gì, kể cả "Hey VEGAS".' : 'Bật tắt trên máy tính.'}>
              {mic === 'missing' || mic === null ? <span className="dim">{mic ? 'Mic chưa mở' : 'Em chưa rõ'}</span> : desk ? <Switch label="Nghe sếp nói" isLabelHidden value={mic === 'on'} onChange={(on) => void desk.mic(on)} /> : <span>{mic === 'on' ? 'Đang bật' : 'Đang tắt'}</span>}
            </Setting>,
            voice && (
              <Setting key="voice" label="Giọng của sếp" hint={`${voice.at ? `Đã thu ngày ${new Date(voice.at).toLocaleDateString('vi-VN')}. Nói với máy tính này` : 'Thu rồi thì nói với máy tính này'}, ${VOICE_RULE}`}>
                {mic === 'off' && <span className="dim">Bật mic trước đã sếp nhé.</span>}
                {voice.at && <Button label="Xoá giọng" size="sm" variant="ghost" onClick={() => void forget()} />}
                <Button label={voice.at ? 'Thu lại' : 'Thu giọng'} size="sm" variant="secondary" isDisabled={mic !== 'on'} onClick={() => void desk!.enrol!()} />
              </Setting>
            ),
          ],
        }}
        extra={{ PC_JOURNAL: <Button label="Xoá hết" size="sm" variant="secondary" onClick={() => void clearJournal()} /> }}
      />
      {dialog}
    </>
  );
}

/** Settings in their groups, and what waits for a restart. One that cannot work yet (its key is not set: Tính năng says so) is left out. `before` are rows above a setting's own, `extra` beside its control. */
export function SettingList({ data, save, groups, before = {}, extra = {} }: { data: SettingsInfo; save: Save; groups: [string, string[]][]; before?: Record<string, ReactNode[]>; extra?: Record<string, ReactNode> }) {
  const by = new Map(data.settings.filter((s) => !s.off).map((s) => [s.key, s]));
  const waiting = data.settings.filter((s) => !s.live && differs(s.running, s.value)).map((s) => SETTING[s.key]?.label ?? s.key);
  return (
    <>
      <RestartBrain waiting={waiting} />
      {groups.filter(([, keys]) => keys.some((k) => by.has(k) || before[k])).map(([title, keys]) => (
        <section key={title} aria-label={title} className="setting-list">
          <h2>{title}</h2>
          <ul>
            {keys.flatMap((k) => [
              ...(before[k] ?? []).map((row, i) => row && <li key={`${k}-before-${i}`}>{row}</li>),
              by.has(k) && (
                // remounts when the saved value changes, so the field shows it
                <li key={`${k}:${JSON.stringify(by.get(k)!.value)}`}>
                  <Line s={by.get(k)!} save={save} extra={extra[k]} />
                </li>
              ),
            ])}
          </ul>
        </section>
      ))}
    </>
  );
}

export const Setting = ({ label, hint, name, children }: { label: string; hint: ReactNode; name?: string; children: ReactNode }) => (
  <div className="setting" data-setting={name}>
    <div>
      <b>{label}</b>
      <small>{hint}</small>
    </div>
    <div className="setting-control">{children}</div>
  </div>
);

/** One setting: its name, what it does, its control. A switch and a choice save at once; what is typed has Lưu. */
function Line({ s, save, extra }: { s: SettingRow; save: Save; extra?: ReactNode }) {
  const [draft, setDraft, latest] = useDraft<unknown>(s.value);
  const meta = SETTING[s.key] ?? { label: s.key, hint: '' };
  const k = s.kind;
  const options = k.type === 'enum' ? k.options : s.key === 'TTS_VOICE_VI' && VOICES_VI.includes(s.value as string) ? VOICES_VI : null;
  const typed = k.type !== 'bool' && !options;
  const why = !s.live && differs(s.running, s.value) ? `Đang chạy với ${OPTION[s.running as string] ?? String(s.running)} tới khi khởi động lại bộ não.` : '';
  return (
    <Setting label={meta.label} hint={[meta.hint, why].filter(Boolean).join(' ')} name={s.key}>
      {extra}
      {s.source === 'page' && <Button label="Về mặc định" size="sm" variant="ghost" clickAction={() => save(s.key, null)} />}
      {k.type === 'bool' ? (
        <Switch label={meta.label} isLabelHidden value={s.value as boolean} changeAction={(v) => save(s.key, v)} />
      ) : options ? (
        <Choice label={meta.label} value={s.value as string} options={options.map((o) => [o, OPTION[o] ?? o])} onChange={(v) => void (v !== s.value && save(s.key, v))} />
      ) : k.type === 'number' ? (
        <NumberInput label={meta.label} isLabelHidden value={draft as number} onChange={setDraft} min={k.min} max={k.max} step={k.step} isIntegerOnly={k.step === 1} formatValue={(n) => n.toLocaleString('vi-VN', { maximumFractionDigits: 4 })} {...(meta.unit && { units: meta.unit })} width={140} />
      ) : k.type === 'time' ? (
        <Clock label={meta.label} isLabelHidden value={draft as string} onChange={setDraft} />
      ) : (
        <TextInput label={meta.label} isLabelHidden value={draft as string} onChange={setDraft} width={260} />
      )}
      {/* enabled while typing too: a number field commits only on blur or Enter, and clicking here blurs it first */}
      {typed && <Button label="Lưu" size="sm" variant={differs(draft, s.value) ? 'primary' : 'secondary'} clickAction={() => (differs(latest.current, s.value) ? save(s.key, latest.current) : undefined)} />}
    </Setting>
  );
}
