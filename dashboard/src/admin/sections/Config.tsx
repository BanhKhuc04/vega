import { useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { useToast } from '@astryxdesign/core/Toast';
import { ApiError, api, errorText, post, time, useCommand, useLoad } from '../api';
import type { ConfigCheck, ConfigName, ConfigText, ConfigVersion, Touch } from '../api';
import { Choice, Loading, Note, Rows, Title, useConfirm } from '../ui';

const FILE: Record<ConfigName, string> = { scenes: 'scenes.yaml', rules: 'rules.yaml', devices: 'devices.yaml' };
const NOTE = { missing: ['chưa có thiết bị', 'warning'], skipped: ['bỏ qua', 'neutral'], confirm: ['cần Confirm', 'info'] } as const;

/** Cảnh & luật (brief 0034 S2, Y1–Y4): edit scenes.yaml and rules.yaml, check, save, history; devices.yaml only to read. */
export default function Config() {
  const [name, setName] = useState<ConfigName>('scenes');
  return (
    <>
      <Choice label="Tệp cấu hình" value={name} onChange={setName} options={[['scenes', 'Cảnh'], ['rules', 'Luật'], ['devices', 'Zigbee']]} />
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
      if (status === 409) toast({ body: 'Bản này vừa được lưu ở nơi khác (tab khác?). Chép phần bạn sửa ra, rồi tải lại trang.', type: 'error' });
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

  return (
    <>
      {dialog}
      <Note>
        {!editable
          ? `${c.file ?? 'DEVICES_FILE chưa đặt'}: chỉ xem. File này đặt tên topic MQTT cho Zigbee2MQTT, sửa sai là mất điều khiển thiết bị; sửa trong repo.`
          : c.source === 'page'
            ? `Đang dùng bản sửa trên trang (lưu ${time(c.ts!)}). File của repo (${c.file ?? 'chưa đặt'}) là bản gốc.`
            : `Đang dùng file của repo (${c.file ?? `chưa đặt ${name === 'scenes' ? 'SCENES_FILE' : 'RULES_FILE'}: trống`}). Lưu ở đây thì bản sửa được dùng thay nó.`}
      </Note>
      <div className="admin-mono">
        <TextArea label={FILE[name]} value={text} onChange={editable ? setDraft : undefined} isReadOnly={!editable} rows={16} width="100%" hasSpellCheck={false} />
      </div>
      {editable && (
        <div className="admin-row">
          <Button label="Kiểm tra" variant="secondary" isDisabled={!!checked} clickAction={runCheck} />
          {/* onClick, not clickAction: a transition would hold the confirm dialog back */}
          <Button label="Lưu" variant="primary" isDisabled={!changed || !checked || checked.errors.length > 0} onClick={() => void save()} />
          {changed && <Button label="Bỏ thay đổi" variant="secondary" onClick={() => setDraft(null)} />}
          <Note>{!changed ? 'Sửa văn bản rồi bấm Kiểm tra.' : !checked ? 'Bấm Kiểm tra trước khi lưu.' : checked.errors.length ? 'Sửa các lỗi rồi kiểm tra lại.' : 'Không có lỗi: lưu được.'}</Note>
        </div>
      )}
      {checked?.errors.map((x) => <Banner key={x.text} status="error" title={x.line ? `Dòng ${x.line}: ${x.text}` : x.text} />)}
      {checked?.warnings.map((x) => <Banner key={x} status="warning" title={x} />)}
      {checked && (
        <>
          <Title>{name === 'scenes' ? 'Mỗi cảnh làm gì' : 'Mỗi luật làm gì'}</Title>
          <Rows
            label={name === 'scenes' ? 'Các cảnh' : 'Các luật'}
            idKey="key"
            data={checked.items.map((x, i) => ({ ...x, key: i }))}
            empty={name === 'scenes' ? 'Chưa có cảnh nào.' : 'Chưa có luật nào.'}
            columns={[
              { key: 'name', header: name === 'scenes' ? 'Cảnh' : 'Luật' },
              ...(name === 'rules' ? [{ key: 'when' as const, header: 'Khi' }] : []),
              { key: 'touches', header: 'Thiết bị (không chạy gì khi kiểm tra)', renderCell: (x) => <span className="admin-touches">{x.touches.map(touch)}</span> },
              ...(name === 'scenes' && !changed
                ? [{ key: 'run' as const, header: '', renderCell: (x: { name: string }) => <Button label="Chạy thử" size="sm" variant="secondary" clickAction={() => command(`bật chế độ ${x.name}`)} /> }]
                : []),
            ]}
          />
          <Note>
            {name === 'scenes'
              ? 'Khoá cửa và bơm tưới không bao giờ bị cảnh bật/tắt. Thiết bị rủi ro cao vẫn hỏi xác nhận trên màn VEGAS. "Chạy thử" gửi lệnh như khi bạn nói.'
              : 'Luật không bao giờ bật/tắt thiết bị rủi ro cao. Luật tạo từ gợi ý (nút Tạo của VEGAS) nằm riêng, không ở đây.'}
          </Note>
        </>
      )}
      {editable && (
        <>
          <Title>Lịch sử (20 bản gần nhất)</Title>
          <Rows
            label="Lịch sử"
            idKey="id"
            data={history as (ConfigVersion & Record<string, unknown>)[]}
            empty="Chưa lưu bản nào trên trang."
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
