import { useEffect, useMemo, useState } from 'react';
import { CommandPalette, CommandPaletteInput } from '@astryxdesign/core/CommandPalette';
import { useToast } from '@astryxdesign/core/Toast';
import { createStaticSource } from '@astryxdesign/core/Typeahead';
import { api, errorText, post } from './api';
import type { DeviceRow } from './api';
import { SECTIONS } from './sections';

/**
 * Ctrl+K: go to a section, or switch a device. Switching sends "bật/tắt <phrase>" like a spoken command, so a high-risk
 * device still waits for Confirm on the VEGAS screen.
 */
export default function Palette({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const toast = useToast();
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  useEffect(() => {
    if (isOpen) api<DeviceRow[]>('/api/devices').then(setDevices, () => {});
  }, [isOpen]);
  const items = useMemo(
    () => [
      ...SECTIONS.map((s) => ({ id: `go:${s.id}`, label: `Mở ${s.label}` })),
      ...devices.filter((d) => d.phrase && d.on !== undefined && d.online).map((d) => ({ id: `cmd:${d.on ? 'tắt' : 'bật'} ${d.phrase}`, label: `${d.on ? 'Tắt' : 'Bật'} ${d.name} (${d.room})` })),
    ],
    [devices],
  );
  const source = useMemo(() => createStaticSource(items), [items]);
  const pick = (id: string) => {
    onOpenChange(false);
    if (id.startsWith('go:')) return void (location.hash = id.slice(3));
    post<{ answer: string }>('/api/command', { text: id.slice(4) }).then(
      (r) => toast({ body: r.answer || 'Xong.' }),
      (e: unknown) => toast({ body: errorText(e), type: 'error' }),
    );
  };
  return <CommandPalette isOpen={isOpen} onOpenChange={onOpenChange} searchSource={source} label="Tìm nhanh: mục hoặc thiết bị" emptySearchText="Không có gì khớp." input={<CommandPaletteInput label="Tìm mục hoặc thiết bị" placeholder="Gõ tên mục hoặc thiết bị…" />} onValueChange={pick} />;
}
