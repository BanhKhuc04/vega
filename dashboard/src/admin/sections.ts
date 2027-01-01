/** The parts of Cài đặt, in menu order; each loads only when opened (brief 0034 A3). What the owner changes comes first, the technical parts last. */
import { lazy } from 'react';
import type { ComponentType } from 'react';
import type { Snapshot } from '../data/types';
import type { Desk } from '../desk/bridge';

/** What the app knows live, for the parts that show it. */
export interface PageProps {
  desk: Desk | null;
  mic: Snapshot['mic'];
  /** Goes up with every answer: a sentence may have changed what a part shows. */
  answers: number;
}
export interface Section {
  id: string;
  label: string;
  page: ComponentType<PageProps>;
}
export const TECH = 'Chi tiết kỹ thuật';
export const GROUPS: [title: string, sections: Section[]][] = [
  ['Cài đặt', [{ id: 'settings', label: 'Chung', page: lazy(() => import('./sections/Settings')) }]],
  [
    'Dữ liệu của sếp',
    [
      { id: 'memory', label: 'Trí nhớ', page: lazy(() => import('./sections/Memory')) },
      { id: 'lists', label: 'Danh sách và lời nhắc', page: lazy(() => import('./sections/Lists')) },
      { id: 'study', label: 'Lịch học và chi tiêu', page: lazy(() => import('./sections/Study')) },
    ],
  ],
  [
    'Nhà',
    [
      { id: 'devices', label: 'Thiết bị', page: lazy(() => import('./sections/Devices')) },
      { id: 'home', label: 'Cây và cửa', page: lazy(() => import('./sections/HomeEsp')) },
    ],
  ],
  [
    TECH,
    [
      { id: 'modules', label: 'Tính năng', page: lazy(() => import('./sections/Modules')) },
      { id: 'config', label: 'Cảnh và luật', page: lazy(() => import('./sections/Config')) },
      { id: 'costs', label: 'Chi phí AI', page: lazy(() => import('./sections/Costs')) },
      { id: 'commands', label: 'Lịch sử lệnh', page: lazy(() => import('./sections/Commands')) },
      { id: 'system', label: 'Máy và dịch vụ', page: lazy(() => import('./sections/System')) },
      { id: 'advanced', label: 'Giới hạn và khoá', page: lazy(() => import('./sections/Advanced')) },
      { id: 'audit', label: 'Nhật ký thay đổi', page: lazy(() => import('./sections/Audit')) },
    ],
  ],
];
export const SECTIONS = GROUPS.flatMap(([, list]) => list);
/** Cây và cửa has something to show only in a home with a plant waterer or a door lock. */
export const inMenu = (s: Section, plantsOrDoors: boolean) => s.id !== 'home' || plantsOrDoors;

/** The part an address opens: `#cai-dat/devices`. An unknown one, or one that is gone (the old page's own Hôm nay), is the first; #access was folded into Tính năng (brief 0035 T2). */
export function sectionOf(hash: string): Section {
  const id = hash.split('/')[1];
  return SECTIONS.find((s) => s.id === (id === 'access' ? 'modules' : id)) ?? SECTIONS[0]!;
}
export const href = (s: Section) => (s === SECTIONS[0] ? '#cai-dat' : `#cai-dat/${s.id}`);
