/** The admin page's sections, in menu order; each loads only when opened (brief 0034 A3). */
import { lazy } from 'react';
import type { ComponentType } from 'react';
import { Brain, Cpu, GraduationCap, History, Server, LayoutDashboard, ListChecks, Puzzle, Sprout, Settings2, SquareTerminal, Wallet, Workflow } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface Section {
  id: string;
  label: string;
  icon: LucideIcon;
  page: ComponentType;
}
export const SECTIONS: Section[] = [
  { id: 'today', label: 'Hôm nay', icon: LayoutDashboard, page: lazy(() => import('./sections/Today')) },
  { id: 'devices', label: 'Thiết bị', icon: Cpu, page: lazy(() => import('./sections/Devices')) },
  { id: 'home', label: 'Cây & cửa', icon: Sprout, page: lazy(() => import('./sections/HomeEsp')) },
  { id: 'lists', label: 'Danh sách & nhắc', icon: ListChecks, page: lazy(() => import('./sections/Lists')) },
  { id: 'study', label: 'Học & chi tiêu', icon: GraduationCap, page: lazy(() => import('./sections/Study')) },
  { id: 'config', label: 'Cảnh & luật', icon: Workflow, page: lazy(() => import('./sections/Config')) },
  { id: 'memory', label: 'Trí nhớ', icon: Brain, page: lazy(() => import('./sections/Memory')) },
  { id: 'commands', label: 'Lệnh', icon: SquareTerminal, page: lazy(() => import('./sections/Commands')) },
  { id: 'costs', label: 'Chi phí', icon: Wallet, page: lazy(() => import('./sections/Costs')) },
  { id: 'system', label: 'Hệ thống', icon: Server, page: lazy(() => import('./sections/System')) },
  { id: 'modules', label: 'Module', icon: Puzzle, page: lazy(() => import('./sections/Modules')) },
  { id: 'settings', label: 'Cài đặt', icon: Settings2, page: lazy(() => import('./sections/Settings')) },
  { id: 'audit', label: 'Nhật ký', icon: History, page: lazy(() => import('./sections/Audit')) },
];
