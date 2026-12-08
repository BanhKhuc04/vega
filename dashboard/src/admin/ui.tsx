/** Small pieces shared by the admin sections, built from Astryx components. */
import { useState } from 'react';
import type { ReactNode } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Table } from '@astryxdesign/core/Table';
import type { TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { Series } from './api';

export type Tone = 'success' | 'warning' | 'error' | 'neutral';
const TONE_LABEL: Record<Tone, string> = { success: 'tốt', warning: 'cần xem', error: 'lỗi', neutral: '' };

/** One figure with its label and a line under it; the dot says good / look / wrong. */
export function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: Tone }) {
  return (
    <Card padding={3}>
      <VStack gap={0.5}>
        <Text type="supporting">{label}</Text>
        <span className="admin-stat" data-stat={label}>
          {tone && tone !== 'neutral' && <StatusDot variant={tone} label={TONE_LABEL[tone]} />}
          <Text type="large" weight="semibold" hasTabularNumbers>
            {value}
          </Text>
        </span>
        {sub && <Text type="supporting">{sub}</Text>}
      </VStack>
    </Card>
  );
}

export const Stats = ({ children }: { children: ReactNode }) => (
  <Grid columns={{ minWidth: 160 }} gap={2}>
    {children}
  </Grid>
);

export const Title = ({ children }: { children: ReactNode }) => <Heading level={2}>{children}</Heading>;
export const Note = ({ children }: { children: ReactNode }) => <Text type="supporting" as="p">{children}</Text>;

/** A dot and a word: on / off, online / offline. */
export const Dot = ({ tone, label }: { tone: Tone; label: string }) => (
  <span className="admin-stat">
    <StatusDot variant={tone === 'neutral' ? 'neutral' : tone} label={label} />
    <Text type="body">{label}</Text>
  </span>
);

/** An Astryx table inside its own sideways scroller, so a wide table never widens the page on a phone. */
export function Rows<T extends Record<string, unknown>>({ data, columns, idKey, label, empty }: { data: T[]; columns: TableColumn<T>[]; idKey: keyof T & string; label: string; empty?: string }) {
  return (
    <div className="admin-scroll" role="region" aria-label={label} tabIndex={0}>
      <Table data={data} columns={columns} idKey={idKey} density="compact" dividers="rows" verticalAlign="top" emptyState={empty ? <Text type="supporting">{empty}</Text> : false} />
    </div>
  );
}

/** A small line of the last 24 h (M18); the title says lowest and highest. */
export function Spark({ s }: { s: Series }) {
  const v = s.points.map((p) => p[1]);
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const t0 = s.points[0]![0];
  const t1 = s.points.at(-1)![0];
  const pts = s.points.map(([t, y]) => `${(((t - t0) / (t1 - t0 || 1)) * 100).toFixed(1)},${(hi === lo ? 10 : 18 - ((y - lo) / (hi - lo)) * 16).toFixed(1)}`).join(' ');
  return (
    <span className="admin-spark" title={`${s.metric}: ${lo} – ${hi}`}>
      <svg viewBox="0 0 100 20" width="100" height="20" aria-hidden="true">
        <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </span>
  );
}

/** A few buttons, one pressed. Not SegmentedControl: that alone is 12 KB of the page's 450 KB budget (brief 0034 A3). */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="admin-row" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <Button key={v} label={text} size="sm" variant={v === value ? 'primary' : 'secondary'} aria-pressed={v === value} onClick={() => onChange(v)} />
      ))}
    </div>
  );
}

/** While a section loads: its error if the brain refused, else a placeholder. */
export function Loading({ error }: { error?: string }) {
  return error ? <Problem error={error} /> : <Skeleton height={120} />;
}

export const Problem = ({ error }: { error: string }) => <Banner status="error" title={error} />;

/** `ask(...)` opens a confirm dialog and resolves true on the action button; render `dialog` once in the section. */
export function useConfirm(): { dialog: ReactNode; ask: (title: string, description: string, actionLabel: string) => Promise<boolean> } {
  const [q, setQ] = useState<{ title: string; description: string; actionLabel: string; done: (ok: boolean) => void; open: boolean }>({ title: '', description: '', actionLabel: 'OK', done: () => {}, open: false });
  const close = (ok: boolean) => {
    if (!q.open) return;
    q.done(ok);
    setQ({ ...q, open: false }); // keeps the text while the dialog animates out
  };
  return {
    // stays mounted: AlertDialog animates in when isOpen turns true, not when it mounts already open
    dialog: <AlertDialog isOpen={q.open} onOpenChange={(open) => !open && close(false)} title={q.title} description={q.description} actionLabel={q.actionLabel} cancelLabel="Thôi" actionVariant="destructive" onAction={() => close(true)} />,
    ask: (title, description, actionLabel) => new Promise((done) => setQ({ title, description, actionLabel, done, open: true })),
  };
}
