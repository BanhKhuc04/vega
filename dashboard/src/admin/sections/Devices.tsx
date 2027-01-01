import { useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Text } from '@astryxdesign/core/Text';
import { Cpu } from 'lucide-react';
import { capital } from '../../desk/text';
import { api, time, useCommand, useLoad } from '../api';
import type { DeviceDetail, DeviceRow, Series } from '../api';
import { Ago, Chart, Choice, DataTable, Detail, Dot, Empty, Facts, Loading, Note, Open, Problem, Rows, Spark, Title, useDetail } from '../ui';

const reading = (d: DeviceRow) =>
  [d.tempC !== undefined && `${d.tempC.toLocaleString('vi-VN')} °C`, d.humidity !== undefined && `${d.humidity}%`, d.co2Ppm !== undefined && `${d.co2Ppm} ppm`, d.presence !== undefined && (d.presence ? 'có người' : 'trống')].filter(Boolean).join(' · ');
const MODES = [['cool', 'Làm lạnh', 'làm lạnh'], ['heat', 'Sưởi', 'sưởi'], ['dry', 'Hút ẩm', 'hút ẩm'], ['fan', 'Chỉ quạt', 'chỉ quạt'], ['auto', 'Tự động', 'tự động']] as const;
const FANS = [['auto', 'Tự động', 'quạt tự động'], ['low', 'Nhẹ', 'quạt nhẹ'], ['medium', 'Vừa', 'quạt vừa'], ['high', 'Mạnh', 'quạt mạnh']] as const;
const RISK: Record<string, string> = { low: 'thấp: bật/tắt ngay', high: 'cao: chờ sếp xác nhận' };
const KIND: Record<string, string> = { esp8266: 'ESP8266', esp32: 'ESP32', 'esp32-s3': 'ESP32-S3', zigbee: 'Zigbee' };

/** Thiết bị: every device with search and sort; a row opens everything about it: fields, 24 h charts, events, controls. */
export default function Devices() {
  const { data, error, reload } = useLoad(() => Promise.all([api<DeviceRow[]>('/api/devices'), api<{ series: Series[] }>('/api/history?hours=24').catch(() => ({ series: [] }))]), 15_000);
  const command = useCommand(reload);
  const detail = useDetail<DeviceRow>();
  if (!data) return <Loading error={error} />;
  const [list, hist] = data;
  if (!list.length) return <Empty title="Chưa có thiết bị nào" hint="Thiết bị tự hiện khi nó gửi meta lên MQTT (ESP, Zigbee)." icon={Cpu} />;
  const series = (key: string) => hist.series.filter((x) => x.device === key && x.points.length > 1);
  const acCount = list.filter((d) => d.ac).length;
  const state = (d: DeviceRow) =>
    d.phrase && d.on !== undefined ? (
      <Switch label={d.name} isLabelHidden value={d.on} isDisabled={!d.online} disabledMessage="Thiết bị đang mất kết nối" changeAction={(on) => command(`${on ? 'bật' : 'tắt'} ${d.phrase}`)} />
    ) : d.ac ? (
      <Text type="body">{d.ac.power === null ? 'chưa gửi lệnh' : d.ac.power ? `bật · ${d.ac.targetC ?? '—'} °C` : 'tắt'}</Text>
    ) : d.on !== undefined ? (
      <Dot tone={d.on ? 'success' : 'neutral'} label={d.on ? 'bật' : 'tắt'} />
    ) : (
      <Text type="body">{reading(d) || '—'}</Text>
    );
  const online = list.filter((d) => d.online).length;
  return (
    <>
      {error && <Problem error={error} />}
      <Note>{`${online} trong ${list.length} thiết bị đang nối. Bấm tên để xem chi tiết và điều khiển.`}</Note>
      <DataTable
        label="Thiết bị"
        idKey="key"
        data={list as (DeviceRow & Record<string, unknown>)[]}
        empty="Chưa có thiết bị nào."
        search={(d) => `${d.name} ${d.room} ${d.key} ${d.kind ?? ''}`}
        phone={['name', 'on', 'online']}
        columns={[
          { key: 'name', header: 'Thiết bị', sortable: true, renderCell: (d) => <Open label={capital(d.name)} onOpen={() => detail.open(d)} /> },
          { key: 'room', header: 'Phòng', sortable: true },
          { key: 'on', header: 'Trạng thái', renderCell: state },
          ...(list.some((d) => series(d.key)[0]) ? [{ key: 'trend' as const, header: '24 giờ qua', renderCell: (d: DeviceRow) => (series(d.key)[0] ? <Spark s={series(d.key)[0]!} /> : null) }] : []),
          { key: 'online', header: 'Kết nối', sortable: true, renderCell: (d) => <Dot tone={d.online ? 'success' : 'error'} label={d.online ? 'đang nối' : 'mất nối'} /> },
          { key: 'updated', header: 'Cập nhật', sortable: true, renderCell: (d) => <Ago ms={d.updated} /> },
        ]}
      />
      <Note>Thiết bị rủi ro cao thì em hỏi xác nhận trước.</Note>
      <Detail title={detail.item ? `${detail.item.name} · ${detail.item.room}` : 'Thiết bị'} isOpen={detail.isOpen} onClose={detail.close}>
        {detail.item && <DeviceInfo key={detail.item.key} row={list.find((x) => x.key === detail.item!.key) ?? detail.item} series={series(detail.item.key)} send={command} acCount={acCount} />}
      </Detail>
    </>
  );
}

function DeviceInfo({ row, series, send, acCount }: { row: DeviceRow; series: Series[]; send: (text: string) => Promise<void>; acCount: number }) {
  const [d, setD] = useState<DeviceDetail | null>(null);
  useEffect(() => {
    api<DeviceDetail>(`/api/device?key=${encodeURIComponent(row.key)}`).then(setD, () => {});
  }, [row.key, row.updated, row.on]);
  return (
    <>
      <div className="admin-row">
        <Badge label={row.online ? 'đang nối' : 'mất nối'} variant={row.online ? 'success' : 'error'} />
        {d?.risk !== undefined && <Badge label={`rủi ro ${d.risk === 'low' ? 'thấp' : d.risk === 'high' ? 'cao' : 'chưa khai (coi là cao)'}`} variant={d.risk === 'low' ? 'neutral' : 'warning'} />}
        {row.kind && <Badge label={KIND[row.kind] ?? row.kind} variant="info" />}
      </div>
      {row.phrase && row.on !== undefined && (
        <div className="admin-row">
          <Button label="Bật" variant={row.on ? 'secondary' : 'primary'} isDisabled={!row.online} clickAction={() => send(`bật ${row.phrase}`)} />
          <Button label="Tắt" variant="secondary" isDisabled={!row.online} clickAction={() => send(`tắt ${row.phrase}`)} />
          <Note>{`Gửi "bật/tắt ${row.phrase}" như khi nói.`}</Note>
        </div>
      )}
      {row.ac && <AcControls row={row} send={send} many={acCount > 1} />}
      <Facts
        items={[
          ['Mã', <code key="k">{row.key}</code>],
          ['Phòng', d?.roomName ?? row.room],
          ['Gọi là', d?.aliases.length ? d.aliases.join(', ') : undefined],
          ['Loại bo mạch', row.kind ? (KIND[row.kind] ?? row.kind) : 'chưa khai'],
          ['Rủi ro', d ? (RISK[d.risk ?? 'high'] ?? d.risk) : undefined],
          ['Đọc được', reading(row) || undefined],
          ['Đất', d?.soilPct !== undefined ? `${Math.round(d.soilPct)}%${d.watering ? ' · đang tưới' : ''}${d.tankEmpty ? ' · bồn hết nước' : ''}` : undefined],
          ['Khoá', d?.locked !== undefined ? `${d.locked ? 'đã khoá' : 'đang mở'}${d.lockout ? ' · vân tay tạm khoá' : ''}` : undefined],
          ['Remote đã học', row.ac ? (d?.acProtocol ?? 'chưa (nói "học remote điều hoà")') : undefined],
          ['Lần cuối báo', <span key="u">{`${time(row.updated)} · `}<Ago ms={row.updated} /></span>],
        ]}
      />
      {series.length > 0 ? (
        <>
          <Title>24 giờ qua</Title>
          {series.map((s) => (
            <Chart key={s.metric} s={s} />
          ))}
        </>
      ) : (
        <Note>Chưa có số đo 24 giờ qua cho thiết bị này.</Note>
      )}
      {d && d.events.length > 0 && (
        <>
          <Title>Sự kiện gần đây</Title>
          <Rows
            label="Sự kiện"
            idKey="ts"
            data={d.events as (DeviceDetail['events'][number] & Record<string, unknown>)[]}
            columns={[
              { key: 'ts', header: 'Lúc', renderCell: (e) => time(e.ts) },
              { key: 'event', header: 'Việc', renderCell: (e) => `${e.event.replace('_', ' ')}${e.by ? ` · ${e.by}` : ''}${e.finger !== null ? ` #${e.finger}` : ''}` },
            ]}
          />
        </>
      )}
    </>
  );
}

/** The infrared air conditioner (brief 0032): each control is a spoken-style command; IR is one-way, so this is what VEGAS sent. */
function AcControls({ row, send, many }: { row: DeviceRow; send: (text: string) => Promise<void>; many: boolean }) {
  const ac = row.ac!;
  const [t, setT] = useState(ac.targetC ?? 26);
  // shortcut: with several air conditioners the room name goes in the command; the local router may ask which one
  const who = many ? `điều hoà ${row.room.toLowerCase()}` : 'điều hoà';
  return (
    <>
      <Title>Điều hoà</Title>
      {!ac.learned && <Note>Board chưa học remote: nói "học remote điều hoà" rồi bấm một nút trên remote.</Note>}
      <div className="admin-row">
        <Button label="Bật" variant={ac.power ? 'secondary' : 'primary'} isDisabled={!row.online || !ac.learned} clickAction={() => send(`bật ${who}`)} />
        <Button label="Tắt" variant="secondary" isDisabled={!row.online || !ac.learned} clickAction={() => send(`tắt ${who}`)} />
        <NumberInput label="Nhiệt độ" value={t} onChange={setT} min={16} max={30} isIntegerOnly units="°C" width={130} />
        <Button label="Đặt nhiệt độ" variant="secondary" isDisabled={!row.online || !ac.learned} clickAction={() => send(`${who} ${t} độ`)} />
      </div>
      <Choice label="Chế độ" value={(ac.mode ?? '') as string} options={MODES.map(([v, l]) => [v, l])} onChange={(v) => void send(`${who} chế độ ${MODES.find((m) => m[0] === v)![2]}`)} />
      <Choice label="Quạt" value={(ac.fanSpeed ?? '') as string} options={FANS.map(([v, l]) => [v, l])} onChange={(v) => void send(`${who} ${FANS.find((f) => f[0] === v)![2]}`)} />
      <Note>Hồng ngoại chỉ gửi một chiều: đây là lệnh VEGAS gửi gần nhất, không phải trạng thái đọc từ máy.</Note>
    </>
  );
}
