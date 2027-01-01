/** Pieces shared by the admin sections, built from Astryx components (brief 0034; the design pass of PR 3). */
import { useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Drawer } from '@astryxdesign/core/Drawer';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Table, pixel, proportional, useTableSortable, useTableSortableState } from '@astryxdesign/core/Table';
import type { TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Timestamp } from '@astryxdesign/core/Timestamp';
import { VStack } from '@astryxdesign/core/VStack';
import { useToast } from '@astryxdesign/core/Toast';
import { Check, RotateCcw } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { errorText, post } from './api';
import type { Series } from './api';
import { Question } from '../desk/Question';
import { capital } from '../desk/text';

export type Tone = 'success' | 'warning' | 'error' | 'neutral';
const TONE_LABEL: Record<Tone, string> = { success: 'tốt', warning: 'cần xem', error: 'lỗi', neutral: '' };

/** "5 phút trước", with the exact time on hover. */
export const Ago = ({ ms }: { ms: number }) => <Timestamp value={ms} format="relative" hasTooltip type="supporting" />;

/**
 * One figure: an icon, its label, the value with a dot (good / look / wrong), a bar when it is a share of something
 * (budget, disk, RAM), a line under it and when it was measured.
 */
export function Stat({ label, value, sub, tone, icon: Icon, bar, at }: { label: string; value: string; sub?: ReactNode; tone?: Tone; icon?: LucideIcon; bar?: { value: number; max: number }; at?: number | null }) {
  return (
    <Card padding={3}>
      <VStack gap={1}>
        <span className="admin-stat">
          {Icon && <Icon size={16} aria-hidden="true" className="admin-icon" />}
          <Text type="supporting">{label}</Text>
        </span>
        <span className="admin-stat" data-stat={label}>
          {tone && tone !== 'neutral' && <StatusDot variant={tone} label={TONE_LABEL[tone]} />}
          <Text type="large" weight="semibold" hasTabularNumbers>
            {capital(value)}
          </Text>
        </span>
        {bar && <ProgressBar label={`${label}: ${Math.round((bar.value / Math.max(bar.max, 1e-9)) * 100)}%`} isLabelHidden value={Math.min(bar.value, bar.max)} max={Math.max(bar.max, 1e-9)} variant={tone === 'error' ? 'error' : tone === 'warning' ? 'warning' : 'accent'} />}
        {sub && <Text type="supporting">{sub}</Text>}
        {at ? <Ago ms={at} /> : null}
      </VStack>
    </Card>
  );
}

// 150: two cards a row on a phone, not one long column
export const Stats = ({ children, min = 150 }: { children: ReactNode; min?: number }) => (
  <Grid columns={{ minWidth: min }} gap={2} className="admin-stats">
    {children}
  </Grid>
);

export const Title = ({ children }: { children: ReactNode }) => <Heading level={2}>{children}</Heading>;
export const Note = ({ children }: { children: ReactNode }) => <Text type="supporting" as="p">{children}</Text>;

/** Nothing to show yet, and what to do about it. */
export const Empty = ({ title, hint, icon: Icon }: { title: string; hint?: string; icon?: LucideIcon }) => (
  <EmptyState title={title} {...(hint && { description: hint })} {...(Icon && { icon: <Icon size={28} aria-hidden="true" /> })} headingLevel={3} isCompact />
);

/** A dot and a word: on / off, online / offline. */
export const Dot = ({ tone, label }: { tone: Tone; label: string }) => (
  <span className="admin-stat">
    <StatusDot variant={tone === 'neutral' ? 'neutral' : tone} label={label} />
    <Text type="body">{capital(label)}</Text>
  </span>
);

/** A column without a width of its own is never too narrow to read: the table scrolls sideways instead. The one without a heading holds the row's button: at the right end. */
const fit = <T extends Record<string, unknown>>(columns: TableColumn<T>[]) => columns.map((c) => ({ ...c, ...(c.header === '' && { align: 'end' as const }), width: c.width ?? (c.header === '' ? pixel(112) : proportional(1)) }));

/** An Astryx table inside its own sideways scroller, so a wide table never widens the page on a phone. With no rows: one line, no empty table. */
export function Rows<T extends Record<string, unknown>>({ data, columns, idKey, label, empty }: { data: T[]; columns: TableColumn<T>[]; idKey: keyof T & string; label: string; empty?: string }) {
  if (!data.length && empty) return <Note>{empty}</Note>;
  return (
    <div className="admin-scroll" role="region" aria-label={label} tabIndex={0}>
      <Table data={data} columns={fit(columns)} idKey={idKey} density="compact" dividers="rows" verticalAlign="middle" emptyState={false} />
    </div>
  );
}

/** Things to get done, each with a round box to tick, as on Hôm nay. `children`: what adds one more, in the same card. */
export function Ticks<T extends { id: number }>({ data, label, empty, word, done, row, children }: { data: T[]; label: string; empty: string; /** what ticking says: "Đã mua" */ word: string; done: (item: T) => Promise<unknown>; row: (item: T) => { lead?: ReactNode; text: string; sub?: string }; children?: ReactNode }) {
  const [busy, setBusy] = useState<number[]>([]);
  return (
    <div className="ticks">
      {data.length > 0 ? (
        <ul aria-label={label}>
          {data.map((item) => {
            const { lead, text, sub } = row(item);
            const on = busy.includes(item.id);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className={`tick${on ? ' on' : ''}`}
                  disabled={on}
                  title={word}
                  aria-label={`${word}: ${text}`}
                  onClick={async () => {
                    setBusy((b) => [...b, item.id]);
                    await done(item).finally(() => setBusy((b) => b.filter((id) => id !== item.id)));
                  }}
                >
                  <Check size={16} strokeWidth={3} aria-hidden="true" />
                </button>
                {lead}
                <span>
                  {capital(text)}
                  {sub && <small>{sub}</small>}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="dim">{empty}</p>
      )}
      {children}
    </div>
  );
}

/** Fewer rows than this are seen at a glance: no search box. */
const SEARCH_FROM = 8;
/**
 * A table to work with: a search box (over `search(row)`, from eight rows on), columns marked `sortable` sort on a header click, and the count.
 * Open a row's detail from a button in its first cell (see `Open`), so it works with the keyboard too.
 * `phone` lists the columns kept below 640 px; the others are in the row's detail.
 */
export function DataTable<T extends Record<string, unknown>>({ data, columns, idKey, label, empty, search, toolbar, phone }: { data: T[]; columns: TableColumn<T>[]; idKey: keyof T & string; label: string; empty: string; search?: (row: T) => string; toolbar?: ReactNode; phone?: string[] }) {
  const narrow = usePhone();
  const shown = narrow && phone ? columns.filter((c) => phone.includes(c.key)) : columns;
  const [q, setQ] = useState('');
  const long = data.length >= SEARCH_FROM || !!toolbar; // a filter in the toolbar shortens the table: the box stays
  const f = long ? q.trim().toLowerCase() : '';
  const rows = f && search ? data.filter((r) => search(r).toLowerCase().includes(f)) : data;
  const { sortedData, sortConfig } = useTableSortableState({ data: rows });
  const sort = useTableSortable<T>(sortConfig);
  if (!data.length && !toolbar) return <Note>{empty}</Note>;
  return (
    <VStack gap={2}>
      {((search && long) || toolbar) && (
        <div className="admin-row admin-tools">
          {search && long && <TextInput type="search" label={`Tìm trong ${label.toLowerCase()}`} isLabelHidden placeholder="Tìm…" value={q} onChange={setQ} hasClear width="min(100%, 320px)" />}
          {toolbar}
          <Text type="supporting">{f ? `${rows.length} trong ${data.length} dòng` : `${data.length} dòng`}</Text>
        </div>
      )}
      <div className="admin-scroll" role="region" aria-label={label} tabIndex={0}>
        <Table data={sortedData} columns={fit(shown)} idKey={idKey} plugins={{ sort }} density="compact" dividers="rows" verticalAlign="middle" emptyState={<Text type="supporting" className="admin-empty">{f ? 'Không có dòng nào khớp.' : empty}</Text>} />
      </div>
    </VStack>
  );
}

/** The first cell of a row: its name, as a button that opens the detail. */
export const Open = ({ label, onOpen }: { label: string; onOpen: () => void }) => (
  <span className="admin-open">
    <Button label={label} variant="ghost" size="sm" onClick={onOpen} />
  </span>
);

const PHONE = '(max-width: 639px)';
/** Whether the screen is phone-narrow (Astryx's own mobile width point). */
export function usePhone(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const q = matchMedia(PHONE);
      q.addEventListener('change', changed);
      return () => q.removeEventListener('change', changed);
    },
    () => matchMedia(PHONE).matches,
  );
}

/** Which row's detail is open. The drawer stays mounted (it animates on `isOpen`), so the last item stays while it closes. */
export function useDetail<T>(): { item: T | null; isOpen: boolean; open: (item: T) => void; close: () => void } {
  const [s, setS] = useState<{ item: T | null; isOpen: boolean }>({ item: null, isOpen: false });
  return { ...s, open: (item) => setS({ item, isOpen: true }), close: () => setS((x) => ({ ...x, isOpen: false })) };
}

/** A side panel with everything about one thing; full width on a phone. */
export function Detail({ title, isOpen, onClose, children }: { title: string; isOpen: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Drawer isOpen={isOpen} onOpenChange={(o) => !o && onClose()} label={title} side="end" width="min(520px, 100vw)" experimental={{ isFullWidthOnMobile: true }} padding={4}>
      {/* never wider than the screen, whatever width point the drawer goes by; long ids and badges wrap */}
      <VStack gap={4} className="admin-detail">
        <div className="admin-row admin-between">
          <Heading level={2}>{title}</Heading>
          <Button label="Đóng" variant="ghost" size="sm" onClick={onClose} />
        </div>
        {children}
      </VStack>
    </Drawer>
  );
}

/** Label and value pairs; empty values are left out. */
export const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <MetadataList columns={1}>
    {items
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => (
        <MetadataListItem key={k} label={k}>
          {v}
        </MetadataListItem>
      ))}
  </MetadataList>
);

/** A small line of the last 24 h (M18); the title says lowest and highest. */
export function Spark({ s, width = 100 }: { s: Series; width?: number }) {
  const v = s.points.map((p) => p[1]);
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const t0 = s.points[0]![0];
  const t1 = s.points.at(-1)![0];
  const pts = s.points.map(([t, y]) => `${(((t - t0) / (t1 - t0 || 1)) * 100).toFixed(1)},${(hi === lo ? 10 : 18 - ((y - lo) / (hi - lo)) * 16).toFixed(1)}`).join(' ');
  return (
    <span className="admin-spark" title={`${s.metric}: ${lo} – ${hi}`}>
      <svg viewBox="0 0 100 20" width={width} height="20" preserveAspectRatio="none" aria-hidden="true">
        <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
    </span>
  );
}

export const UNIT: Record<string, string> = { temp: '°C', humidity: '%', co2: 'ppm', soil: '%' };
export const METRIC: Record<string, string> = { temp: 'Nhiệt độ', humidity: 'Độ ẩm', co2: 'CO₂', soil: 'Độ ẩm đất' };

/** A larger line chart: lowest, highest and the latest value, and the time it spans. */
export function Chart({ s }: { s: Series }) {
  const v = s.points.map((p) => p[1]);
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const unit = UNIT[s.metric] ?? '';
  const fmt = (x: number) => `${Math.round(x * 10) / 10}${unit ? ` ${unit}` : ''}`;
  const t0 = s.points[0]![0];
  const t1 = s.points.at(-1)![0];
  const pts = s.points.map(([t, y]) => `${(((t - t0) / (t1 - t0 || 1)) * 300).toFixed(1)},${(hi === lo ? 40 : 76 - ((y - lo) / (hi - lo)) * 72).toFixed(1)}`).join(' ');
  return (
    <figure className="admin-chart">
      <figcaption className="admin-row admin-between">
        <Text type="label">{METRIC[s.metric] ?? s.metric}</Text>
        <Text type="supporting">{`bây giờ ${fmt(v.at(-1)!)} · thấp ${fmt(lo)} · cao ${fmt(hi)}`}</Text>
      </figcaption>
      <svg viewBox="0 0 300 80" width="100%" height="80" preserveAspectRatio="none" role="img" aria-label={`${METRIC[s.metric] ?? s.metric} 24 giờ: từ ${fmt(lo)} đến ${fmt(hi)}`}>
        <polyline points={`0,80 ${pts} 300,80`} className="admin-chart-area" />
        <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </figure>
  );
}

/** While a section loads: its error if the brain refused, else a placeholder shaped like a page. */
export function Loading({ error }: { error?: string }) {
  return error ? (
    <Problem error={error} />
  ) : (
    <VStack gap={2}>
      <Grid columns={{ minWidth: 150 }} gap={2}>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} height={96} />
        ))}
      </Grid>
      <Skeleton height={220} />
    </VStack>
  );
}

export const Problem = ({ error, status = 'error' }: { error: string; status?: 'error' | 'warning' | 'info' }) => <Banner status={status} title={error} />;

/** A few buttons, one pressed. Not SegmentedControl: that alone is 12 KB (brief 0034 A3). */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="admin-row" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <Button key={v} label={text} size="sm" variant={v === value ? 'primary' : 'secondary'} aria-pressed={v === value} onClick={() => onChange(v)} />
      ))}
    </div>
  );
}

/** `ask(...)` opens a confirm dialog and resolves true on the action button; render `dialog` once in the section. */
export function useConfirm(): { dialog: ReactNode; ask: (title: string, description: string, actionLabel: string) => Promise<boolean> } {
  const [q, setQ] = useState<{ title: string; description: string; action: string; done: (yes: boolean) => void } | null>(null);
  return {
    dialog: q && (
      <Question
        role="alertdialog"
        title={q.title}
        action={q.action}
        answer={(yes) => {
          setQ(null);
          q.done(yes);
        }}
      >
        <p>{q.description}</p>
      </Question>
    ),
    ask: (title, description, action) => new Promise((done) => setQ({ title, description, action, done })),
  };
}

/**
 * A field's draft plus a ref to its latest value: a click on Lưu runs before React re-renders with the value the field
 * committed on blur, so the save reads the ref, not the state.
 */
export function useDraft<T>(initial: T): [T, (v: T) => void, { readonly current: T }] {
  const [draft, setDraftState] = useState(initial);
  const latest = useRef(initial);
  return [
    draft,
    (v: T) => {
      latest.current = v;
      setDraftState(v);
    },
    latest,
  ];
}

/** Saved changes the brain reads only when it starts: what waits, and a button that restarts it. */
export function RestartBrain({ waiting }: { waiting: string[] }) {
  const toast = useToast();
  const { dialog, ask } = useConfirm();
  if (!waiting.length) return null;
  const restart = async () => {
    // onClick, not clickAction: the dialog must open now, not after a transition
    if (!(await ask('Khởi động lại bộ não?', 'Em không nghe lệnh khoảng 20 giây, rồi tự nối lại.', 'Khởi động lại'))) return;
    try {
      await post('/api/system/restart', { service: 'vega-brain' });
      toast({ body: 'Em đang khởi động lại bộ não.' });
    } catch (e) {
      toast({ body: errorText(e), type: 'error' });
    }
  };
  return (
    <>
      <Banner
        status="warning"
        title={`Cần khởi động lại bộ não: ${waiting.join(', ')}`}
        description="Em đã lưu, và dùng từ lần khởi động sau."
        endContent={<Button label="Khởi động lại" size="sm" variant="secondary" icon={<RotateCcw size={14} aria-hidden="true" />} onClick={() => void restart()} />}
      />
      {dialog}
    </>
  );
}

/** Valid `HH:MM` (a leading 0 may be left out), padded; otherwise undefined. */
export function clock(text: string): string | undefined {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  return m ? `${m[1]!.padStart(2, '0')}:${m[2]}` : undefined;
}

/**
 * A clock time typed as `HH:MM`. Astryx's TimeInput with its phone sheet weighs ~40 KB gzip, more than a whole section may add (A3).
 * `onChange` gets the time, or undefined while the text is not one.
 */
export function Clock({ label, value, onChange, isLabelHidden }: { label: string; value?: string | undefined; onChange: (v: string | undefined) => void; isLabelHidden?: boolean }) {
  const [text, setText] = useState(value ?? '');
  const bad = text.trim() !== '' && !clock(text);
  return (
    <TextInput
      label={label}
      isLabelHidden={!!isLabelHidden}
      placeholder="07:30"
      value={text}
      onChange={(t) => {
        setText(t);
        onChange(clock(t));
      }}
      width={120}
      {...(bad && { status: { type: 'error', message: 'Giờ dạng HH:MM, ví dụ 07:30' } })}
    />
  );
}
