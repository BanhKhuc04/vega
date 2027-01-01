import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useToast } from '@astryxdesign/core/Toast';
import { Badge } from '@astryxdesign/core/Badge';
import { api, errorText, post, time, useCommand, useLoad } from '../api';
import type { Lists as ListData, Reminder } from '../api';
import { capital, dateText, daysTo, hhmm, inText, timer } from '../../desk/text';
import { Ago, Choice, Clock, Detail, Facts, Loading, Note, Problem, Ticks, Title, useDetail } from '../ui';

/**
 * Danh sách và lời nhắc (brief 0034 S3): the shopping and to-do lists, reminders, timers and alarms. Every change is a command,
 * the same words as saying it, so it goes through the local router like a spoken one.
 */
const LISTS = [
  { key: 'shop', title: 'Mua sắm', add: (t: string) => `thêm ${t} vào danh sách mua sắm`, done: (t: string) => `xoá ${t} khỏi danh sách mua sắm`, doneLabel: 'Đã mua', item: 'Món', empty: 'Danh sách mua sắm đang trống.' },
  { key: 'todo', title: 'Việc cần làm', add: (t: string) => `thêm việc: ${t}`, done: (t: string) => `xoá việc ${t}`, doneLabel: 'Xong', item: 'Việc', empty: 'Không còn việc nào.' },
] as const;
const KINDS = {
  remind: { label: 'Nhắc', prefix: 'nhắc tôi', placeholder: '3 giờ chiều gọi mẹ' },
  timer: { label: 'Hẹn giờ', prefix: 'hẹn giờ', placeholder: '10 phút luộc trứng' },
  alarm: { label: 'Báo thức', prefix: 'báo thức', placeholder: '6 giờ 30 mỗi ngày' },
} as const;

function Adder({ label, placeholder, send }: { label: string; placeholder: string; send: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const go = async () => {
    if (!text.trim()) return;
    await send(text.trim());
    setText('');
  };
  return (
    <form
      className="admin-row"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <TextInput label={label} isLabelHidden value={text} onChange={setText} placeholder={placeholder} width="min(100%, 320px)" />
      <Button label="Thêm" type="submit" isDisabled={!text.trim()} />
    </form>
  );
}

export default function Lists() {
  const { data, error, reload } = useLoad(() => Promise.all([api<ListData>('/api/lists'), api<Reminder[]>('/api/reminders')]));
  const command = useCommand(reload);
  const [kind, setKind] = useState<keyof typeof KINDS>('remind');
  const detail = useDetail<Reminder>();
  if (!data) return <Loading error={error} />;
  const [lists, reminders] = data;
  const now = Date.now();
  return (
    <>
      {error && <Problem error={error} />}
      <div className="two">
        {LISTS.map((l) => (
          <section key={l.key} className="admin-section">
            <Title>{`${l.title} (${lists[l.key].length})`}</Title>
            <Ticks label={l.title} data={lists[l.key]} empty={l.empty} word={l.doneLabel} done={(i) => command(l.done(i.text))} row={(i) => ({ text: i.text })}>
              <Adder label={`Thêm vào ${l.title.toLowerCase()}`} placeholder={l.key === 'shop' ? 'Thêm món: sữa, trứng' : 'Thêm việc: gọi thợ sửa máy giặt'} send={(t) => command(l.add(t))} />
            </Ticks>
          </section>
        ))}
      </div>

      <section className="admin-section">
        <Title>Nhắc, hẹn giờ, báo thức</Title>
        <div className="ticks times">
          {reminders.length > 0 ? (
            <ul aria-label="Lời nhắc">
              {reminders.map((r) => {
                const t = timer(r.text);
                const away = daysTo(r.at, now);
                return (
                  <li key={r.id}>
                    <b className="num">{hhmm(r.at)}</b>
                    <button type="button" className="plain" onClick={() => detail.open(r)}>
                      {capital(t ? t.title : r.text)}
                      <small>{capital([t && 'hẹn giờ', r.every ?? (away === 0 ? inText(r.at - now) : away === 1 ? 'ngày mai' : dateText(r.at))].filter(Boolean).join(', '))}</small>
                    </button>
                    <Button label="Huỷ" size="sm" variant="secondary" clickAction={() => command(`huỷ nhắc ${r.id}`)} />
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="dim">Không có lời nhắc, hẹn giờ hay báo thức nào đang chờ.</p>
          )}
          <Choice label="Loại" value={kind} onChange={setKind} options={Object.entries(KINDS).map(([k, x]) => [k as keyof typeof KINDS, x.label])} />
          <Adder key={kind} label={`${KINDS[kind].label}: lúc nào, việc gì`} placeholder={KINDS[kind].placeholder} send={(t) => command(`${KINDS[kind].prefix} ${t}`)} />
        </div>
      </section>
      <Detail title={detail.item ? capital(detail.item.text) : 'Lời nhắc'} isOpen={detail.isOpen} onClose={detail.close}>
        {detail.item && <ReminderInfo key={detail.item.id} r={reminders.find((x) => x.id === detail.item!.id) ?? detail.item} gone={!reminders.some((x) => x.id === detail.item!.id)} reload={reload} cancel={() => command(`huỷ nhắc ${detail.item!.id}`)} />}
      </Detail>
    </>
  );
}

/** One reminder, timer or alarm: when, how it repeats; snooze it (not one on some days only: that would move every one of them), move it to another clock time, or cancel it. */
function ReminderInfo({ r, gone, reload, cancel }: { r: Reminder; gone: boolean; reload: () => void; cancel: () => Promise<void> }) {
  const toast = useToast();
  const [at, setAt] = useState<string | undefined>(undefined);
  const move = async (to: number, said: string) => {
    try {
      const { at } = await post<{ at: number }>('/api/reminders/move', { id: r.id, at: to });
      toast({ body: `Đã dời sang ${time(at)}${said}.` });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
    reload();
  };
  /** The next time the clock shows HH:MM (today, else tomorrow). */
  const next = (hhmm: string) => {
    const d = new Date();
    d.setHours(Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)), 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d.getTime();
  };
  const base = Math.max(r.at, Date.now());
  return (
    <>
      <div className="admin-row">
        <Badge label={r.every ?? 'một lần'} variant={r.every ? 'info' : 'neutral'} />
        {gone && <Badge label="đã chạy hoặc đã huỷ" variant="warning" />}
      </div>
      <Facts
        items={[
          ['Lúc', <span key="at">{`${time(r.at)} · `}<Ago ms={r.at} /></span>],
          ['Lặp', r.every ? `${r.every}, cùng giờ` : 'không'],
          ['Mã', `#${r.id}`],
        ]}
      />
      {!gone && (
        <>
          {!r.repeat && (
            <>
              <Title>Hoãn</Title>
              <div className="admin-row">
                {([[10, '10 phút'], [60, '1 giờ'], [24 * 60, '1 ngày']] as const).map(([m, l]) => (
                  <Button key={m} label={`+ ${l}`} variant="secondary" clickAction={() => move(base + m * 60_000, '')} />
                ))}
              </div>
            </>
          )}
          <Title>Đổi giờ</Title>
          <div className="admin-row">
            <Clock label="Giờ mới" onChange={setAt} />
            <Button label="Dời" isDisabled={!at} clickAction={() => move(next(at!), r.every ? `, rồi ${r.every} giờ đó` : '')} />
          </div>
          <Note>{r.every ? 'Các lần sau cũng theo giờ mới.' : 'Giờ đã qua hôm nay thì dời sang ngày mai.'}</Note>
          <div className="admin-row">
            <Button label="Huỷ lời nhắc" variant="destructive" clickAction={cancel} />
          </div>
        </>
      )}
    </>
  );
}
