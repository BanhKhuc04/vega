import { useEffect, useRef, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { useToast } from '@astryxdesign/core/Toast';
import { ApiError, api, errorText, post, time, useCommand, useLoad } from '../api';
import type { ConfigCheck, ConfigName, ConfigText, ConfigVersion, Touch } from '../api';
import { lineDiff, lineRange } from '../diff';
import { Choice, Loading, Note, Rows, Title, useConfirm } from '../ui';

const FILE: Record<ConfigName, string> = { scenes: 'scenes.yaml', rules: 'rules.yaml', pc: 'pc.yaml', devices: 'devices.yaml' };
const ENV: Record<ConfigName, string> = { scenes: 'SCENES_FILE', rules: 'RULES_FILE', pc: 'PC_FILE', devices: 'DEVICES_FILE' };
const ITEM: Record<ConfigName, [string, string, string, string]> = {
  scenes: ['Mỗi cảnh làm gì', 'Các cảnh', 'Chưa có cảnh nào.', 'Cảnh'],
  rules: ['Mỗi luật làm gì', 'Các luật', 'Chưa có luật nào.', 'Luật'],
  pc: ['Mỗi câu lệnh gộp làm gì', 'Các câu lệnh gộp', 'Chưa có câu lệnh gộp nào.', 'Câu lệnh gộp'],
  devices: ['', '', '', ''],
};
const NOTE = { missing: ['chưa có thiết bị', 'warning'], skipped: ['bỏ qua', 'neutral'], confirm: ['cần xác nhận', 'info'] } as const;

/** Cảnh & luật (brief 0034 S2, Y1–Y4): edit scenes.yaml, rules.yaml and pc.yaml (brief 0043), check, save, history; devices.yaml only to read. */
export default function Config() {
  const [name, setName] = useState<ConfigName>('scenes');
  return (
    <>
      <Choice label="Tệp cấu hình" value={name} onChange={setName} options={[['scenes', 'Cảnh'], ['rules', 'Luật'], ['pc', 'Máy tính'], ['devices', 'Zigbee']]} />
      <Editor key={name} name={name} />
    </>
  );
}

const touch = (t: Touch) => (
  <span key={t.device} className="admin-stat">
    <span>{`${t.device}: ${t.on === 'toggle' ? 'đảo' : t.on ? 'bật' : 'tắt'}`}</span>
    {t.note && <Badge label={NOTE[t.note][0]} variant={NOTE[t.note][1]} />}
  </span>
);

function Editor({ name }: { name: ConfigName }) {
  const { data, error, reload } = useLoad(() => Promise.all([api<ConfigText>(`/api/config/${name}`), name === 'devices' ? Promise.resolve([]) : api<ConfigVersion[]>(`/api/config/${name}/history`)]));
  const toast = useToast();
  const command = useCommand(() => {});
  const { dialog, ask } = useConfirm();
  /** null: the text in use, unchanged */
  const [draft, setDraft] = useState<string | null>(null);
  const [check, setCheck] = useState<{ text: string; r: ConfigCheck } | null>(null);
  /** where the caret is: line and column, 1-based */
  const [caret, setCaret] = useState<[number, number] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const editable = name !== 'devices';
  const used = data?.[0];
  // the dry run of the text in use, so its scenes and rules show at once
  useEffect(() => {
    if (!used || !editable) return;
    post<ConfigCheck>(`/api/config/${name}/check`, { text: used.text }).then((r) => setCheck({ text: used.text, r }), () => {});
  }, [used?.hash]);
  if (!data) return <Loading error={error} />;
  const [c, history] = data;
  const text = draft ?? c.text;
  const checked = check?.text === text ? check.r : null;
  const changed = draft !== null && draft !== c.text;

  const runCheck = async () => {
    try {
      setCheck({ text, r: await post<ConfigCheck>(`/api/config/${name}/check`, { text }) });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
  };
  const save = async () => {
    if (!(await ask(`Lưu ${FILE[name]}?`, 'VEGAS dùng bản mới ngay, không cần khởi động lại. Bản đang dùng vẫn nằm trong lịch sử để khôi phục.', 'Lưu'))) return;
    try {
      await api(`/api/config/${name}`, { method: 'PUT', body: JSON.stringify({ text, base: c.hash }) });
      setDraft(null);
      toast({ body: `Đã lưu ${FILE[name]}. VEGAS dùng bản mới ngay.` });
      reload();
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 409) {
        // keeps the draft and loads what is in use now: "Thay đổi" then shows what saving again would overwrite
        toast({ body: 'Bản đang dùng vừa được lưu ở nơi khác (tab khác?). Đã tải bản đó, phần sếp sửa vẫn giữ: xem "Thay đổi" rồi lưu lại.', type: 'error' });
        reload();
      }
      else if (status === 422) setCheck({ text, r: ((e as ApiError).body as { check: ConfigCheck }).check });
      else toast({ body: errorText(e), type: 'error' });
    }
  };
  const restore = async (to: number | 'repo', what: string) => {
    if (!(await ask(`Dùng ${what}?`, `${FILE[name]} đang dùng được thay ngay; nó vẫn nằm trong lịch sử.`, 'Khôi phục'))) return;
    try {
      await post(`/api/config/${name}/restore`, { to });
      setDraft(null);
      toast({ body: `Đã dùng ${what}.` });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
    reload();
  };

  const area = () => box.current?.querySelector('textarea') ?? null;
  const where = () => {
    const ta = area();
    if (!ta) return;
    const before = ta.value.slice(0, ta.selectionStart);
    setCaret([before.split('\n').length, ta.selectionStart - before.lastIndexOf('\n')]);
  };
  /** "Tới dòng N": selects that line and scrolls it into the editor's view */
  const goTo = (n: number) => {
    const ta = area();
    if (!ta) return;
    const [from, to] = lineRange(ta.value, n);
    ta.focus();
    ta.setSelectionRange(from, to);
    ta.scrollTop = Math.max(0, (n - 4) * (parseFloat(getComputedStyle(ta).lineHeight) || 18));
    where();
  };
  const changes = changed ? lineDiff(c.text, text) : [];

  return (
    <>
      {dialog}
      <Note>
        {!editable
          ? `${c.file ?? 'DEVICES_FILE chưa đặt'}: chỉ xem. File này đặt tên topic MQTT cho Zigbee2MQTT, sửa sai là mất điều khiển thiết bị; sửa trong repo.`
          : c.source === 'page'
            ? `Đang dùng bản sửa ở đây (lưu ${time(c.ts!)}). File của repo (${c.file ?? 'chưa đặt'}) là bản gốc.`
            : `Đang dùng file của repo (${c.file ?? `chưa đặt ${ENV[name]}: ${name === 'pc' ? 'dùng mặc định' : 'trống'}`}). Lưu ở đây thì bản sửa được dùng thay nó.`}
      </Note>
      {/* kept while the file is typed in, so the editor below does not jump */}
      {check && (
        <>
          <Title>{`${ITEM[name][0]}${checked ? '' : ' (trước khi sửa)'}`}</Title>
          <Rows
            label={ITEM[name][1]}
            idKey="key"
            data={check.r.items.map((x, i) => ({ ...x, key: i }))}
            empty={ITEM[name][2]}
            columns={[
              { key: 'name', header: ITEM[name][3] },
              ...(name !== 'scenes' ? [{ key: 'when' as const, header: name === 'pc' ? 'Câu nói' : 'Khi' }] : []),
              name === 'pc'
                ? { key: 'touches', header: 'Các bước (theo thứ tự, không chạy gì khi kiểm tra)', renderCell: (x) => <span>{x.touches.map((t) => t.device).join(' → ')}</span> }
                : { key: 'touches', header: 'Thiết bị (không chạy gì khi kiểm tra)', renderCell: (x) => <span className="admin-touches">{x.touches.map(touch)}</span> },
              ...(name === 'scenes' && !changed
                ? [{ key: 'run' as const, header: '', renderCell: (x: { name: string }) => <Button label="Chạy thử" size="sm" variant="secondary" clickAction={() => command(`bật chế độ ${x.name}`)} /> }]
                : []),
            ]}
          />
          <Note>
            {name === 'pc'
              ? 'Em luôn hỏi xác nhận một lần cho cả câu. Bước nào lỗi thì các bước khác vẫn chạy. Telegram không chạy được câu lệnh gộp có bước pc hay close.'
              : name === 'scenes'
              ? 'Khoá cửa và bơm tưới không bao giờ bị cảnh bật/tắt. Thiết bị rủi ro cao thì em hỏi xác nhận trước. "Chạy thử" gửi lệnh như khi sếp nói.'
              : 'Luật không bao giờ bật/tắt thiết bị rủi ro cao. Luật tạo từ gợi ý (nút Tạo của VEGAS) nằm riêng, không ở đây.'}
          </Note>
        </>
      )}
      {/* the file itself: for who wants it, and always where there is nothing else to show */}
      <details className="admin-file" open={!editable || undefined}>
        <summary>{editable ? 'Sửa bằng chữ' : FILE[name]}</summary>
        <div className="admin-mono" ref={box} onKeyUp={where} onMouseUp={where}>
          <TextArea label={FILE[name]} value={text} onChange={editable ? setDraft : undefined} isReadOnly={!editable} rows={16} width="100%" hasSpellCheck={false} />
        </div>
        {editable && (
          <div className="admin-row">
            <Button label="Kiểm tra" variant="secondary" isDisabled={!!checked} clickAction={runCheck} />
            {/* onClick, not clickAction: a transition would hold the confirm dialog back */}
            <Button label="Lưu" variant="primary" isDisabled={!changed || !checked || checked.errors.length > 0} onClick={() => void save()} />
            {changed && <Button label="Bỏ thay đổi" variant="secondary" onClick={() => setDraft(null)} />}
            <Note>{!changed ? 'Sửa văn bản rồi bấm Kiểm tra.' : !checked ? 'Bấm Kiểm tra trước khi lưu.' : checked.errors.length ? 'Sửa các lỗi rồi kiểm tra lại.' : 'Không có lỗi: lưu được.'}</Note>
            <Note>{`${text.split('\n').length} dòng${caret ? ` · con trỏ ở dòng ${caret[0]}, cột ${caret[1]}` : ''}`}</Note>
          </div>
        )}
        {checked?.errors.map((x) => (
          <Banner key={x.text} status="error" title={x.line ? `Dòng ${x.line}: ${x.text}` : x.text} {...(x.line && { endContent: <Button label={`Tới dòng ${x.line}`} size="sm" variant="secondary" onClick={() => goTo(x.line!)} /> })} />
        ))}
        {checked?.warnings.map((x) => <Banner key={x} status="warning" title={x} />)}
        {changes.length > 0 && (
          <>
            <Title>{`Thay đổi so với bản đang dùng (${changes.filter((x) => x.kind === 'add').length} thêm, ${changes.filter((x) => x.kind === 'del').length} bỏ)`}</Title>
            <pre className="admin-pre admin-diff" aria-label="Các dòng thay đổi">
              {changes.slice(0, 200).map((x, i) => (
                <span key={i} className={x.kind === 'add' ? 'admin-diff-add' : 'admin-diff-del'}>{`${x.kind === 'add' ? '+' : '−'} ${String(x.line).padStart(3)}  ${x.text}\n`}</span>
              ))}
              {changes.length > 200 ? `… và ${changes.length - 200} dòng nữa\n` : ''}
            </pre>
          </>
        )}
      </details>
      {editable && (
        <>
          <Title>Lịch sử (20 bản gần nhất)</Title>
          <Rows
            label="Lịch sử"
            idKey="id"
            data={history as (ConfigVersion & Record<string, unknown>)[]}
            empty="Chưa lưu bản nào ở đây."
            columns={[
              { key: 'ts', header: 'Lúc', renderCell: (v) => time(v.ts) },
              { key: 'repo', header: 'Bản', renderCell: (v) => (v.repo ? 'về file của repo' : `${v.lines} dòng`) },
              { key: 'hash', header: '', renderCell: (v) => (v.hash === c.hash ? <Badge label="đang dùng" variant="success" /> : <Button label="Khôi phục" size="sm" variant="secondary" onClick={() => void restore(v.repo ? 'repo' : v.id, `bản lúc ${time(v.ts)}`)} />) },
            ]}
          />
          <div className="admin-row">
            <Button label="Về bản gốc của repo" variant="secondary" isDisabled={c.source === 'repo'} onClick={() => void restore('repo', 'file của repo')} />
          </div>
        </>
      )}
    </>
  );
}
