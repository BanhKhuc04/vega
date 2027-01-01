import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { api, errorText, put, time, useAction, useCommand, useLoad } from '../api';
import { useToast } from '@astryxdesign/core/Toast';
import type { Example, Habit, MemoryItem, VisionSet } from '../api';
import { DataTable, Detail, Dot, Empty, Facts, Loading, Note, Open, Problem, Rows, Title, useConfirm, useDetail, usePhone } from '../ui';
import { Badge } from '@astryxdesign/core/Badge';
import { pixel, proportional } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { Brain } from 'lucide-react';

/** New wording for an item (brief 0035 T5): the brain checks it like a new "nhớ là …" (no passwords; names get an alias). */
function Reword({ id, text, reload }: { id: number; text: string; reload: () => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState(text);
  const next = draft.trim();
  const save = async () => {
    try {
      const r = await put<{ level: string }>('/api/memory', { id, text: next });
      toast({ body: `Đã sửa mục #${id}${r.level === 'private' ? ' (riêng tư)' : ''}.` });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
    reload();
  };
  return (
    <form
      className="admin-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (next && next !== text && next.length <= 300) void save();
      }}
    >
      <TextInput label="Sửa nội dung" value={draft} onChange={setDraft} width="min(100%, 420px)" />
      <Button label="Lưu" type="submit" variant={next && next !== text ? 'primary' : 'secondary'} isDisabled={!next || next === text || next.length > 300} />
    </form>
  );
}

const KIND: Record<string, string> = { fact: 'Sự thật', person: 'Người', preference: 'Sở thích', routine: 'Thói quen', event: 'Sự kiện', lesson: 'Bài học' };

/** Trí nhớ (M9): what VEGAS remembers, the habits it found (M24), and the photos that teach it the home's objects (M27, 0029). */
export default function Memory() {
  const { data, error, reload } = useLoad(() => Promise.all([api<MemoryItem[]>('/api/memory'), api<Habit[]>('/api/habits'), api<VisionSet | null>('/api/vision/set').catch(() => null), api<{ rows: Example[]; jsonl: string }>('/api/examples').catch(() => ({ rows: [], jsonl: '' }))]));
  const command = useCommand(reload);
  const action = useAction(reload);
  const { dialog, ask } = useConfirm();
  const detail = useDetail<MemoryItem>();
  const narrow = usePhone();
  const [label, setLabel] = useState('');
  if (!data) return <Loading error={error} />;
  const [list, habits, vset, examples] = data;
  // brief 0045 B4: the corrections as JSONL, for a LoRA fine-tune of the PC model later
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([examples.jsonl + '\n'], { type: 'application/x-ndjson' }));
    a.download = 'vega-examples.jsonl';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const learned = vset?.learned ?? null;
  const names = vset ? [...new Set([...Object.keys(vset.teach), ...Object.keys(vset.test)])].sort() : [];
  const snap = (set: 'teach' | 'test') => action<{ label: string; n: number }>('/api/vision/photo', { label, set }, (r) => `${r.label}: ${r.n} ảnh để ${set === 'teach' ? 'dạy' : 'kiểm'}.`);
  const objects = names.map((n) => {
    const o = learned?.objects.find((x) => x.label === n);
    return { n, o, unclear: vset!.unclear?.[n] ?? 0, kind: !learned ? '–' : learned.learning ? 'đang học…' : !o ? 'chưa học' : o.reason ? 'không học: ảnh chụp người' : (o.parent ?? 'không có (cả khung hình)') };
  });
  return (
    <>
      {error && <Problem error={error} />}
      {dialog}
      {list.length ? (
        <>
          <DataTable
            label="Mục nhớ"
            idKey="id"
            data={list as (MemoryItem & Record<string, unknown>)[]}
            empty="Em chưa nhớ gì về sếp."
            search={(m) => `${m.text} ${m.kind} ${m.level}`}
            phone={['text', 'actions']}
            columns={[
              { key: 'text', header: 'Nội dung', sortable: true, width: proportional(1.5, { minWidth: 160 }), renderCell: (m) => <Open label={m.text} onOpen={() => detail.open(m)} /> },
              { key: 'kind', header: 'Loại', sortable: true, renderCell: (m) => `${KIND[m.kind] ?? m.kind}${m.pinned ? ' · ghim' : m.expires ? ` · tới ${time(m.expires)}` : ''}` },
              { key: 'level', header: 'Mức', sortable: true, renderCell: (m) => <Dot tone={m.level === 'private' ? 'success' : m.auto ? 'warning' : 'neutral'} label={`${m.level === 'private' ? 'riêng tư' : 'thường'}${m.auto ? ' · tự học' : ''}`} /> },
              { key: 'sent', header: 'Gửi cho AI', renderCell: (m) => (m.sent.n ? `${m.sent.n}× · ${time(m.sent.last!)}` : 'Chưa bao giờ') },
              {
                key: 'actions',
                header: '',
                width: pixel((narrow ? 96 : 248) + (list.some((m) => m.auto) ? 64 : 0)),
                renderCell: (m) => (
                  <span className="admin-row">
                    {m.auto && <Button label="Giữ" size="sm" clickAction={() => action('/api/memory/keep', { id: m.id }, () => `Đã giữ mục #${m.id}.`)} />}
                    {!narrow && <Button label={m.level === 'private' ? 'Đổi thành thường' : 'Đổi thành riêng tư'} size="sm" variant="secondary" clickAction={() => command(`mục ${m.id} ${m.level === 'private' ? 'thường' : 'riêng tư'}`)} />}
                    <Button label="Quên" size="sm" variant="secondary" clickAction={() => command(`quên mục ${m.id}`)} />
                  </span>
                ),
              },
            ]}
          />
          <Note>Mục riêng tư không bao giờ rời Pi. Mục thường chỉ gửi cho AI trên cloud khi câu hỏi liên quan, tên người đã thay bằng bí danh. Mục "tự học" do AI trên PC rút ra từ các lệnh gần đây: chỉ tới AI trên PC, không bao giờ lên cloud, tới khi sếp bấm Giữ.</Note>
        </>
      ) : (
        <Empty title="Em chưa nhớ gì về sếp" hint={'Sếp nói "nhớ là tôi dậy lúc 6 giờ" là em nhớ.'} icon={Brain} />
      )}
      <Detail title={detail.item ? `Mục nhớ #${detail.item.id}` : 'Mục nhớ'} isOpen={detail.isOpen} onClose={detail.close}>
        {detail.item && (() => {
          const m = list.find((x) => x.id === detail.item!.id) ?? detail.item;
          const gone = !list.some((x) => x.id === m.id);
          return (
            <>
              <Text type="large" as="p">
                {m.text}
              </Text>
              <div className="admin-row">
                <Badge label={m.level === 'private' ? 'riêng tư: không rời Pi' : 'thường'} variant={m.level === 'private' ? 'success' : 'neutral'} />
                {m.pinned && <Badge label="ghim" variant="info" />}
                {m.auto && <Badge label="tự học: chỉ AI trên PC" variant="warning" />}
                {gone && <Badge label="đã quên" variant="warning" />}
              </div>
              <Facts
                items={[
                  ['Loại', KIND[m.kind] ?? m.kind],
                  ['Nhớ từ', time(m.created)],
                  ['Hết hạn', m.expires ? time(m.expires) : m.pinned ? 'không (ghim)' : 'không'],
                  ['Gửi cho AI', m.sent.n ? `${m.sent.n} lần, lần cuối ${time(m.sent.last!)}` : 'chưa bao giờ'],
                ]}
              />
              {!gone && (
                <div className="admin-row">
                  {m.auto && <Button label="Giữ" clickAction={() => action('/api/memory/keep', { id: m.id }, () => `Đã giữ mục #${m.id}.`)} />}
                  <Button label={m.level === 'private' ? 'Đổi thành thường' : 'Đổi thành riêng tư'} variant="secondary" clickAction={() => command(`mục ${m.id} ${m.level === 'private' ? 'thường' : 'riêng tư'}`)} />
                  <Button
                    label="Quên mục này"
                    variant="destructive"
                    onClick={async () => {
                      if (await ask(`Quên mục #${m.id}?`, 'Em xoá mục này khỏi trí nhớ. Không lấy lại được.', 'Quên')) await command(`quên mục ${m.id}`);
                    }}
                  />
                </div>
              )}
              {!gone && <Reword key={`${m.id}:${m.text}`} id={m.id} text={m.text} reload={reload} />}
            </>
          );
        })()}
      </Detail>

      <Title>Ví dụ sửa</Title>
      {examples.rows.length ? (
        <>
          <Rows
            label="Ví dụ sửa"
            idKey="id"
            data={examples.rows as (Example & Record<string, unknown>)[]}
            columns={[
              { key: 'said', header: 'Sếp nói' },
              { key: 'fix', header: 'Rồi sửa' },
              { key: 'calls', header: 'Lần sau em làm', renderCell: (x) => (x.calls.length ? x.calls.map((c) => `${c.name} ${Object.values(c.args).join(' ')}`).join(' · ') : `hiểu là "${x.fix}"`) },
              { key: 'ts', header: 'Lúc', renderCell: (x) => time(x.ts) },
              { key: 'forget', header: '', renderCell: (x) => <Button label="Quên" size="sm" variant="secondary" clickAction={() => action('/api/examples/forget', { id: x.id }, () => 'Đã quên ví dụ.')} /> },
            ]}
          />
          <div className="admin-row">
            <Button label="Tải JSONL (cho LoRA)" variant="secondary" onClick={download} />
          </div>
        </>
      ) : (
        <Note>Chưa có ví dụ: khi sếp sửa em ("không, ý tôi là mai học gì") trong 2 phút và lệnh sửa làm được, câu đầu sẽ được hiểu đúng như vậy lần sau, không cần AI.</Note>
      )}

      <Title>Thói quen</Title>
      {habits.length ? (
        <Rows
          label="Thói quen"
          idKey="key"
          data={habits as (Habit & Record<string, unknown>)[]}
          columns={[
            { key: 'at', header: 'Khoảng' },
            { key: 'text', header: 'Việc' },
            { key: 'days', header: 'Số ngày', renderCell: (x) => `${x.days} / 14` },
            { key: 'remove', header: '', renderCell: (x) => <Button label="Bỏ" size="sm" variant="secondary" clickAction={() => action('/api/habits/hide', { key: x.key }, () => 'Đã bỏ thói quen.')} /> },
          ]}
        />
      ) : (
        <Note>Chưa có thói quen: một việc làm trong cùng một giờ, 7 trên 14 ngày qua (đèn, cửa, tưới cây).</Note>
      )}

      <Title>Dạy đồ vật</Title>
      {vset ? (
        <div className="admin-row">
          <TextInput label="Tên đồ vật" value={label} onChange={setLabel} placeholder="ví dụ: Cốc của sếp" width={240} />
          <Button label="Chụp để dạy" clickAction={() => snap('teach')} />
          <Button label="Chụp để kiểm" variant="secondary" clickAction={() => snap('test')} />
          {learned && <Button label="Học lại" variant="secondary" clickAction={() => action('/api/vision/reload', {}, () => 'Đang học lại các ảnh dạy.')} />}
        </div>
      ) : (
        <Note>Khi nào nhà có camera, sếp dạy em nhận đồ vật ở đây.</Note>
      )}
      {objects.length > 0 && (
        <Rows
          label="Đồ vật được dạy"
          idKey="n"
          data={objects}
          columns={[
            { key: 'n', header: 'Đồ vật' },
            { key: 'kind', header: 'Nhận là' },
            { key: 'teach', header: 'Để dạy', renderCell: (x) => String(vset!.teach[x.n] ?? 0) },
            { key: 'used', header: 'Đã dùng', renderCell: (x) => (x.o ? String(x.o.used) : '–') },
            { key: 'unclear', header: 'Mờ', renderCell: (x) => String(x.unclear) },
            { key: 'test', header: 'Để kiểm', renderCell: (x) => String(vset!.test[x.n] ?? 0) },
            {
              key: 'actions',
              header: '',
              width: pixel(208),
              renderCell: (x) => (
                <span className="admin-row">
                  {x.unclear > 0 && <Button label="Xoá ảnh mờ" size="sm" variant="secondary" clickAction={() => action<{ deleted?: number }>('/api/vision/delete', { label: x.n, unclear: true }, (r) => `${x.n}: đã xoá ${r.deleted ?? 0} ảnh mờ.`)} />}
                  <Button
                    label="Xoá"
                    size="sm"
                    variant="destructive"
                    // onClick, not clickAction: clickAction is a React transition, which would hold the dialog back until it ends
                    onClick={async () => {
                      if (await ask(`Xoá ${x.n}?`, 'Xoá đồ vật này và mọi ảnh dạy, ảnh kiểm của nó. Không lấy lại được.', 'Xoá')) await action<{ deleted?: number }>('/api/vision/delete', { label: x.n }, (r) => `${x.n}: đã xoá ${r.deleted ?? 0} ảnh.`);
                    }}
                  />
                </span>
              ),
            },
          ]}
        />
      )}
      {vset && !learned && <Note>vega-vision chưa nhận được đồ vật đã dạy (không có model nhúng, hoặc nó không trả lời).</Note>}
      {vset && <Note>
        Đặt đồ vật ở chỗ camera hay thấy và chụp từ khoảng cách đó, đừng chụp sát: bộ dò phải gọi nó cùng loại như trong khung hình thường ngày (cột "Nhận là"). Chụp 30–50 ảnh để dạy và khoảng 10 ảnh khác để kiểm, từ nhiều phía và nhiều ánh sáng. Ảnh dạy được model nhìn kiểm tra; ảnh "Mờ" không được học. VEGAS không học người: ảnh chụp người (dù đặt tên gì) bị bỏ qua, và người trong khung hình luôn chỉ là "Người". Ảnh chỉ nằm trên Pi trong vision-set/ cạnh cơ sở dữ liệu; camera không giữ gì khác.
      </Note>}
    </>
  );
}
