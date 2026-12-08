import { Switch } from '@astryxdesign/core/Switch';
import { Text } from '@astryxdesign/core/Text';
import { ago, api, useCommand, useLoad } from '../api';
import type { DeviceRow, Series } from '../api';
import { Dot, Loading, Note, Problem, Rows, Spark } from '../ui';

const reading = (d: DeviceRow) =>
  [d.tempC !== undefined && `${d.tempC} °C`, d.humidity !== undefined && `${d.humidity}%`, d.co2Ppm !== undefined && `${d.co2Ppm} ppm`, d.presence !== undefined && (d.presence ? 'có người' : 'trống')].filter(Boolean).join(' · ');

/** Thiết bị: every device, its last 24 h, and a switch that sends "bật/tắt <phrase>" like a spoken command. */
export default function Devices() {
  const { data, error, reload } = useLoad(() => Promise.all([api<DeviceRow[]>('/api/devices'), api<{ series: Series[] }>('/api/history?hours=24').catch(() => ({ series: [] }))]));
  const command = useCommand(reload);
  if (!data) return <Loading error={error} />;
  const [list, hist] = data;
  if (!list.length) return <Note>Chưa có thiết bị nào.</Note>;
  const trend = (d: DeviceRow) => {
    const s = ['temp', 'soil', 'humidity', 'co2'].map((m) => hist.series.find((x) => x.device === d.key && x.metric === m)).find(Boolean);
    return s && s.points.length > 1 ? <Spark s={s} /> : null;
  };
  return (
    <>
      {error && <Problem error={error} />}
      <Rows
        label="Thiết bị"
        idKey="key"
        data={list as (DeviceRow & Record<string, unknown>)[]}
        columns={[
          { key: 'room', header: 'Phòng' },
          { key: 'name', header: 'Thiết bị' },
          {
            key: 'on',
            header: 'Trạng thái',
            renderCell: (d) =>
              d.phrase && d.on !== undefined ? (
                <Switch label={d.name} isLabelHidden value={d.on} isDisabled={!d.online} disabledMessage="Thiết bị đang offline" changeAction={(on) => command(`${on ? 'bật' : 'tắt'} ${d.phrase}`)} />
              ) : d.on !== undefined ? (
                <Dot tone={d.on ? 'success' : 'neutral'} label={d.on ? 'bật' : 'tắt'} />
              ) : (
                <Text type="body">{reading(d) || '—'}</Text>
              ),
          },
          { key: 'trend', header: '24 giờ qua', renderCell: trend },
          { key: 'online', header: 'Online', renderCell: (d) => <Dot tone={d.online ? 'success' : 'error'} label={d.online ? 'có' : 'không'} /> },
          { key: 'updated', header: 'Cập nhật', renderCell: (d) => ago(d.updated) },
        ]}
      />
      <Note>Thiết bị rủi ro cao vẫn hỏi xác nhận trên màn VEGAS.</Note>
    </>
  );
}
