import { Button } from '@astryxdesign/core/Button';
import { useToast } from '@astryxdesign/core/Toast';
import { Cpu, DatabaseBackup, GitCommitHorizontal, HardDrive, HeartPulse, Monitor, RotateCcw, Thermometer, Wrench } from 'lucide-react';
import { ApiError, ago, api, errorText, post, problemText, useLoad } from '../api';
import type { SystemInfo } from '../api';
import { Ago, DataTable, Dot, Loading, Note, Problem, Stat, Stats, Title, useConfirm } from '../ui';
import type { Tone } from '../ui';

/** What each restart costs, said in the confirmation (brief 0034 O4). */
const AFTER: Record<string, string> = {
  'vega-brain': 'VEGAS không nghe lệnh khoảng 20 giây; trang này mất kết nối một lúc rồi tự nối lại.',
  'vega-voice': 'Giọng đọc Piper tạm dừng khoảng 20 giây; VEGAS vẫn trả lời bằng chữ.',
  'vega-vision': 'Camera và nhận đồ vật tạm dừng khoảng 30 giây.',
  'vega-ui': 'Màn VEGAS và trang này tải lại, mất khoảng 10 giây.',
  mosquitto: 'Mọi thiết bị, màn VEGAS và bộ não mất kết nối MQTT khoảng 10 giây rồi tự nối lại.',
};
const OPS_ERROR: Record<string, string> = { unknown_service: 'tên không có trong danh sách', stale: 'lệnh tới quá trễ', too_soon: 'vừa khởi động lại dưới 60 giây trước', failed: 'docker báo lỗi' };

/** The Pi 3: when its watchdog last beat and, from contract v20, its temperature, memory and power (brief 0035 T1). */
/** "3 ngày 4 giờ", "2 giờ 5 phút", "40 phút": how long a board has run since it booted (brief 0036). */
const uptime = (s: number) => (s >= 86400 ? `${Math.floor(s / 86400)} ngày ${Math.floor((s % 86400) / 3600)} giờ` : s >= 3600 ? `${Math.floor(s / 3600)} giờ ${Math.floor((s % 3600) / 60)} phút` : `${Math.floor(s / 60)} phút`);

function Pi3({ h, now }: { h: SystemInfo['health']; now: number }) {
  const w = h?.watch;
  const t = w?.throttled ?? null;
  // vcgencmd get_throttled: bit 0 under-voltage now, bit 16 since boot
  const power = t === null ? null : t & 1 ? 'đang thiếu điện' : t & 0x10000 ? 'đã thiếu điện từ lúc khởi động' : 'đủ điện';
  const parts = [w?.tempC != null && `${Math.round(w.tempC)} °C`, w?.memPct != null && `RAM ${w.memPct}%`, power].filter(Boolean);
  const silent = h?.watchAt != null && now - h.watchAt > 300_000;
  return (
    <Stat
      label="Pi 3"
      icon={HeartPulse}
      value={h?.watchAt != null ? ago(h.watchAt, now) : '—'}
      sub={h?.watchAt == null ? 'watchdog chưa cài' : parts.length ? `nhịp tim · ${parts.join(' · ')}` : 'nhịp tim gần nhất'}
      tone={h?.watchAt == null ? 'neutral' : silent ? 'error' : power && power !== 'đủ điện' ? 'warning' : 'success'}
      {...(w?.memPct != null && { bar: { value: w.memPct, max: 100 } })}
    />
  );
}

/** The PC (brief 0041): online or not, pc-agent's version and contract, its host, since or last seen. */
function Pc({ s }: { s: SystemInfo }) {
  const pc = s.pc;
  const mine = s.version?.contract;
  if (!pc) return <Stat label="Máy tính" icon={Monitor} value="—" sub="pc-agent chưa báo trạng thái (cần contract v24)" tone="neutral" />;
  const other = pc.online && mine != null && pc.contract !== mine;
  const when = pc.at == null ? '' : pc.online ? ` · bật ${ago(pc.at, s.now)}` : ` · lần cuối thấy ${ago(pc.at, s.now)}`;
  const about = [pc.host, pc.agent && `agent ${pc.agent}`, pc.contract != null && `contract v${pc.contract}${other ? ` (Pi v${mine})` : ''}`].filter(Boolean).join(' · ');
  return <Stat label="Máy tính" icon={Monitor} value={pc.online ? 'online' : 'offline'} sub={`${about || 'pc-agent'}${when}`} tone={!pc.online ? 'error' : other ? 'warning' : 'success'} />;
}

/** Hệ thống: the Pi 4, its containers (restart one through ops.sh), the Pi 3 watchdog, backup, the ESP boards (brief 0034 S5). */
export default function System() {
  const { data: s, error, reload } = useLoad(() => api<SystemInfo>('/api/system'), 15_000);
  const toast = useToast();
  const { dialog, ask } = useConfirm();
  if (!s) return <Loading error={error} />;
  const h = s.health;
  const p = s.pi;
  const b = h?.backup;
  const health = (x: string): Tone => (x === 'unhealthy' ? 'error' : x === 'healthy' ? 'success' : 'neutral');
  // every container health.sh reports, and those ops.sh may restart even when health.sh is not running here
  const rows = [...(h?.services ?? [])];
  for (const name of s.ops.services) if (!rows.some((r) => r.name === name)) rows.push({ name, state: '—', health: '—', restarts: 0 });
  const restart = async (name: string) => {
    if (!(await ask(`Khởi động lại ${name}?`, AFTER[name] ?? 'Container này dừng rồi chạy lại.', 'Khởi động lại'))) return;
    try {
      const r = await post<{ ok?: boolean; sent?: boolean }>('/api/system/restart', { service: name });
      toast({ body: r.sent ? `Đã gửi lệnh khởi động lại ${name}.` : `${name} đã khởi động lại.` });
    } catch (e) {
      const why = e instanceof ApiError && typeof (e.body as { error?: unknown })?.error === 'string' ? OPS_ERROR[(e.body as { error: string }).error] : undefined;
      toast({ body: why ? `${name}: không khởi động lại, ${why}.` : errorText(e), type: 'error' });
    }
    reload();
  };
  // brief 0043: the PC journal (app names and minutes, 7 days), cleared on request
  const clearJournal = async () => {
    if (!(await ask('Xoá hết nhật ký máy tính?', 'Mọi ngày trong nhật ký (tên app và số phút) bị xoá, không khôi phục được. Việc ghi vẫn chạy nếu đang bật.', 'Xoá hết'))) return;
    try {
      const r = await post<{ rows: number }>('/api/pc/journal/clear', {});
      toast({ body: `Đã xoá nhật ký máy tính (${r.rows} dòng).` });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
  };
  return (
    <>
      {error && <Problem error={error} />}
      {!s.ops.ready && <Problem error="Chưa có trợ giúp ops.sh trên Pi: nút khởi động lại bị khoá. Chạy lại sudo infra/pi/setup.sh để cài dịch vụ vega-ops." />}
      {h?.problems.map((x) => <Problem key={x.title + x.detail} error={problemText(x, h, s.now)} />)}
      <Stats>
        <Stat label="Pi 4" icon={Thermometer} value={p?.tempC != null ? `${Math.round(p.tempC)} °C` : '—'} sub={p ? `CPU ${p.cpuPct ?? '—'}% · RAM ${p.memPct ?? '—'}%` : 'chưa có số đo'} tone={p?.tempC != null && p.tempC >= 75 ? 'warning' : undefined} {...(p?.memPct != null && { bar: { value: p.memPct, max: 100 } })} />
        <Stat label="Thời gian chạy" icon={Cpu} value={p?.uptimeS != null ? `${Math.floor(p.uptimeS / 86400)} ngày ${Math.floor((p.uptimeS % 86400) / 3600)} giờ` : '—'} sub="từ lần khởi động Pi gần nhất" />
        <Stat label="Ổ đĩa" icon={HardDrive} value={h?.diskFreePct != null ? `${Math.round(h.diskFreePct)}%` : '—'} sub="còn trống" tone={h?.diskFreePct != null && h.diskFreePct < 10 ? 'error' : undefined} {...(h?.diskFreePct != null && { bar: { value: 100 - h.diskFreePct, max: 100 } })} />
        <Pi3 h={h} now={s.now} />
        <Stat label="Backup" icon={DatabaseBackup} value={!h ? 'không ở máy này' : !b ? 'chưa có' : b.ok ? ago(Date.parse(b.ts), s.now) : 'lỗi'} sub={b ? (b.ok ? (b.offsite ? 'có cả bản ngoài Pi' : 'chỉ trên Pi') : (b.error ?? '')) : ''} tone={!h ? 'neutral' : !b || !b.ok || !b.offsite ? 'warning' : 'success'} />
        <Pc s={s} />
        <Stat label="Phiên bản Pi 4" icon={GitCommitHorizontal} value={s.version?.commit ? s.version.commit.slice(0, 7) : '—'} sub={s.version ? `contract v${s.version.contract}${s.version.commit ? '' : ' · commit không rõ (chạy bằng setup.sh để biết)'}` : 'bộ não cũ, chưa báo'} />
        <Stat label="Trợ giúp ops.sh" icon={Wrench} value={s.ops.ready ? 'sẵn sàng' : 'chưa chạy'} sub="khởi động lại container thay bộ não" tone={s.ops.ready ? 'success' : 'warning'} />
      </Stats>

      <Title>{`Container${h?.reportedAt ? ` · báo ${ago(h.reportedAt, s.now)}` : ''}`}</Title>
      <DataTable
        label="Container"
        idKey="name"
        data={rows}
        empty="Không có container nào."
        search={(r) => `${r.name} ${r.state} ${r.health}`}
        columns={[
          { key: 'name', header: 'Dịch vụ', sortable: true, renderCell: (r) => <code>{r.name}</code> },
          { key: 'state', header: 'Trạng thái', sortable: true, renderCell: (r) => (r.state === '—' ? '—' : <Dot tone={r.state === 'running' ? 'success' : 'error'} label={r.state} />) },
          { key: 'health', header: 'Sức khoẻ', sortable: true, renderCell: (r) => (r.health === '—' ? '—' : <Dot tone={health(r.health)} label={r.health} />) },
          { key: 'restarts', header: 'Tự khởi động lại', align: 'end', sortable: true },
          {
            key: 'act',
            header: '',
            renderCell: (r) =>
              s.ops.services.includes(r.name) ? (
                // onClick, not clickAction: clickAction is a React transition, which would hold the dialog back until it ends
                <Button label="Khởi động lại" size="sm" variant="secondary" icon={<RotateCcw size={14} aria-hidden="true" />} isDisabled={!s.ops.ready} onClick={() => void restart(r.name)} />
              ) : null,
          },
        ]}
      />
      {!h && <Note>Báo cáo container (health.sh) chỉ chạy trên Pi; ở đây chỉ hiện các container ops.sh được phép khởi động lại.</Note>}

      <Title>Board ESP</Title>
      <DataTable
        label="Board ESP"
        idKey="key"
        data={s.boards}
        empty="Chưa có board ESP nào gửi meta."
        search={(x) => `${x.name} ${x.room} ${x.key} ${x.kind}`}
        columns={[
          { key: 'name', header: 'Board', sortable: true },
          { key: 'room', header: 'Phòng', sortable: true },
          { key: 'kind', header: 'Loại', sortable: true, renderCell: (x) => x.kind.toUpperCase() },
          { key: 'online', header: 'Online', sortable: true, renderCell: (x) => <Dot tone={x.online ? 'success' : 'error'} label={x.online ? 'có' : 'không'} /> },
          { key: 'rssi', header: 'Wi-Fi', align: 'end', sortable: true, renderCell: (x) => (x.rssi == null ? '—' : <Dot tone={x.rssi >= -67 ? 'success' : x.rssi >= -75 ? 'warning' : 'error'} label={`${x.rssi} dBm`} />) },
          { key: 'uptimeS', header: 'Chạy được', align: 'end', sortable: true, renderCell: (x) => (x.uptimeS == null ? '—' : uptime(x.uptimeS)) },
          { key: 'fw', header: 'Firmware', sortable: true, renderCell: (x) => x.fw ?? '—' },
          { key: 'updated', header: 'Lần cuối báo', sortable: true, renderCell: (x) => <Ago ms={x.updated} /> },
        ]}
      />
      <Note>Wi-Fi: từ −67 dBm trở lên là tốt, dưới −75 dBm hay rớt mạng. Board nạp firmware trước brief 0036 hiện "—"; nạp lại qua mạng bằng firmware/flash-ota.sh. Pi 3 (Uptime Kuma, Zigbee2MQTT, DNS, tai vệ tinh) chỉ hiện nhịp tim watchdog ở đây.</Note>
      <Title>Nhật ký máy tính</Title>
      <Note>Bật hay tắt ở mục Cài đặt (mặc định tắt). Chỉ có tên app và số phút, không có tiêu đề cửa sổ; giữ 7 ngày. Nói "xoá nhật ký" cũng được.</Note>
      <div>
        <Button label="Xoá hết nhật ký" size="sm" variant="secondary" onClick={() => void clearJournal()} />
      </div>
      <Note>Chỉ khởi động lại được 5 container cố định, mỗi container tối đa một lần mỗi phút, luôn hỏi lại trước; lệnh nói không làm được việc này. Mọi lần khởi động lại ghi vào Nhật ký.</Note>
      {dialog}
    </>
  );
}
