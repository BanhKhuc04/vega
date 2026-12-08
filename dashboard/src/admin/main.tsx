/**
 * VEGAS admin (brief 0034): replaces the Console (M8). Astryx (React 19, pre-built StyleX CSS) in the theme's dark mode;
 * one section per hash, each loaded only when opened. Every value goes in as text (React escapes it).
 */
import '@astryxdesign/theme-neutral/fonts.css';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './admin.css';
import { Suspense, lazy, useEffect, useState } from 'react';
import type { ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { AppShell } from '@astryxdesign/core/AppShell';
import { LayerProvider } from '@astryxdesign/core/Layer';
import { SideNav, SideNavHeading, SideNavItem } from '@astryxdesign/core/SideNav';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Theme } from '@astryxdesign/core/theme';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';

const SECTIONS: { id: string; label: string; page: ComponentType }[] = [
  { id: 'today', label: 'Hôm nay', page: lazy(() => import('./sections/Today')) },
  { id: 'devices', label: 'Thiết bị', page: lazy(() => import('./sections/Devices')) },
  { id: 'home', label: 'Cây & cửa', page: lazy(() => import('./sections/HomeEsp')) },
  { id: 'lists', label: 'Danh sách & nhắc', page: lazy(() => import('./sections/Lists')) },
  { id: 'config', label: 'Cảnh & luật', page: lazy(() => import('./sections/Config')) },
  { id: 'memory', label: 'Trí nhớ', page: lazy(() => import('./sections/Memory')) },
  { id: 'commands', label: 'Lệnh', page: lazy(() => import('./sections/Commands')) },
  { id: 'costs', label: 'Chi phí', page: lazy(() => import('./sections/Costs')) },
  { id: 'access', label: 'Quyền truy cập', page: lazy(() => import('./sections/Access')) },
];

const current = () => SECTIONS.find((s) => `#${s.id}` === location.hash) ?? SECTIONS[0]!;

function App() {
  const [section, setSection] = useState(current);
  useEffect(() => {
    const on = () => setSection(current());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => void (document.title = `${section.label} · VEGAS`), [section]);
  const Page = section.page;
  return (
    <AppShell
      height="auto"
      contentPadding={4}
      sideNav={
        <SideNav header={<SideNavHeading heading="VEGAS" subheading="Quản trị" headingHref="#today" />} footer={<SideNavItem label="Về màn VEGAS" href="/" />} aria-label="Các mục">
          {SECTIONS.map((s) => (
            <SideNavItem key={s.id} label={s.label} href={`#${s.id}`} isSelected={s === section} />
          ))}
        </SideNav>
      }
    >
      <VStack gap={4}>
        <Heading level={1}>{section.label}</Heading>
        <Suspense fallback={<Skeleton height={120} />}>
          <Page key={section.id} />
        </Suspense>
      </VStack>
    </AppShell>
  );
}

createRoot(document.getElementById('root')!).render(
  <Theme theme={neutralTheme} mode="dark">
    {/* toasts and dialogs draw in this layer */}
    <LayerProvider>
      <App />
    </LayerProvider>
  </Theme>,
);
