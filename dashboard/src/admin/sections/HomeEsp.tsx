import { useState } from 'react';
import { WATER_MAX_S } from '@vega/contract';
import { Button } from '@astryxdesign/core/Button';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { ago, api, time, useCommand, useLoad } from '../api';
import type { DoorEvent, Home, Series } from '../api';
import { Chart, Loading, Note, Problem, Rows, Stat, Stats, Title, useConfirm } from '../ui';

function doorEvent(e: DoorEvent): string {
  const finger = e.finger !== null ? (e.who ?? `vân tay #${e.finger}`) : '';
  switch (e.event) {
    case 'unlock':
      return `mở bởi ${e.by === 'finger' ? finger : e.by === 'button' ? 'nút bên trong' : 'VEGAS'}`;
    case 'lockout':
      return 'khoá vân tay tạm (quét sai nhiều lần)';
    case 'enrolled':
      return `đã đăng ký vân tay #${e.finger}`;
    case 'deleted':
      return `đã xoá vân tay #${e.finger}`;
    case 'enroll_failed':
      return `chưa đăng ký được vân tay #${e.finger}`;
    default:
      return e.event.replace('_', ' ');
  }
}

/** Cây & cửa (M19, brief 0025): the plant waterer and the door lock. Every button is an ordinary command, so unlocking
 * still waits for "yes" on the VEGAS screen. */
export default function HomeEsp() {
  const { data, error, reload } = useLoad(() => Promise.all([api<Home>('/api/home'), api<{ series: Series[] }>('/api/history?hours=24').catch(() => ({ series: [] }))]));
  const command = useCommand(reload);
  const { dialog, ask } = useConfirm();
  const [secs, setSecs] = useState(10);
  const [finger, setFinger] = useState(1);
  if (!data) return <Loading error={error} />;
  const [h, hist] = data;
  if (!h.plants.length && !h.doors.length) return <Note>Chưa có máy tưới cây hay khoá cửa (brief 0025).</Note>;
  return (
    <>
      {error && <Problem error={error} />}
      {dialog}
      {h.plants.map((p) => {
        const s = hist.series.find((x) => x.device === p.key && x.metric === 'soil');
        return (
          <section key={p.key} className="admin-section">
            <Title>{`${p.room} · ${p.name}`}</Title>
            <Stats>
              <Stat label="Độ ẩm đất" value={p.soilPct !== null ? `${Math.round(p.soilPct)}%` : '—'} sub={p.online ? `cập nhật ${ago(p.updated)}` : 'offline'} tone={p.online ? undefined : 'error'} />
              <Stat label="Bồn nước" value={p.tankEmpty ? 'hết' : 'còn'} sub={p.tankEmpty ? 'đổ nước trước khi tưới' : undefined} tone={p.tankEmpty ? 'warning' : 'success'} />
              <Stat label="Bơm" value={p.watering ? 'đang tưới' : 'nghỉ'} />
            </Stats>
            {s && s.points.length > 1 ? <Chart s={s} /> : <Note>Chưa có số đo độ ẩm 24 giờ qua.</Note>}
            <div className="admin-row">
              <NumberInput label="Số giây" value={secs} onChange={setSecs} min={1} max={WATER_MAX_S} isIntegerOnly units="s" width={140} />
              {/* shortcut: the command cannot name a plant, so the button is for a home with one waterer; ask by voice otherwise */}
              <Button label="Tưới" isDisabled={!p.online || p.tankEmpty || p.watering || h.plants.length > 1} clickAction={() => command(`tưới cây ${secs} giây`)} />
            </div>
          </section>
        );
      })}
      {h.doors.map((d) => (
        <section key={d.key} className="admin-section">
          <Title>{`${d.room} · ${d.name}`}</Title>
          <Stats>
            <Stat label="Khoá" value={d.locked === false ? 'đang mở' : d.locked ? 'đã khoá' : '—'} sub={d.online ? `cập nhật ${ago(d.updated)}` : 'offline'} tone={d.online ? (d.locked === false ? 'warning' : 'success') : 'error'} />
            <Stat label="Vân tay" value={d.lockout ? 'tạm khoá' : 'bình thường'} sub={d.lockout ? 'sau nhiều lần quét sai, 60 s' : undefined} tone={d.lockout ? 'warning' : 'success'} />
          </Stats>
          <div className="admin-row">
            <Button label="Mở khoá" isDisabled={!d.online} clickAction={() => command('mở cửa')} />
            <Note>VEGAS hỏi xác nhận trên màn của nó trước.</Note>
          </div>
          <div className="admin-row">
            <NumberInput label="Số vân tay" value={finger} onChange={setFinger} min={1} max={127} isIntegerOnly width={140} />
            <Button label="Đăng ký" variant="secondary" isDisabled={!d.online} clickAction={() => command(`đăng ký vân tay số ${finger}`)} />
            <Button
              label="Xoá"
              variant="destructive"
              isDisabled={!d.online}
              // onClick, not clickAction: clickAction is a React transition, which would hold the dialog back until it ends
              onClick={async () => {
                if (await ask(`Xoá vân tay #${finger}?`, 'Ngón tay này sẽ không mở được cửa nữa cho tới khi đăng ký lại.', 'Xoá')) await command(`xoá vân tay số ${finger}`);
              }}
            />
          </div>
          <Note>Sau khi bấm Đăng ký, ấn nút trong hộp khoá trong vòng 30 giây.</Note>
          <Rows label="Nhật ký cửa" idKey="ts" data={d.events as (DoorEvent & Record<string, unknown>)[]} empty="Chưa có sự kiện cửa." columns={[{ key: 'ts', header: 'Lúc', renderCell: (e) => time(e.ts) }, { key: 'event', header: 'Việc', renderCell: doorEvent }]} />
        </section>
      ))}
      {h.doors.length > 0 && (
        // 0027 R2: guest mode, the same as saying "có khách" / "hết khách"
        <div className="admin-row">
          <Button label={h.guests ? 'Khách đã về' : 'Có khách tới nửa đêm'} variant="secondary" clickAction={() => command(h.guests ? 'hết khách' : 'có khách')} />
          <Note>{h.guests ? 'Chế độ khách đang bật: cửa mở khi không ai ở nhà chỉ là thông báo thường, không báo động.' : 'Khi bật, cửa mở lúc không ai ở nhà chỉ là thông báo thường, không báo động.'}</Note>
        </div>
      )}
    </>
  );
}
