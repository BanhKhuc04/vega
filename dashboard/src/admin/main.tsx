/**
 * VEGAS admin (brief 0034): replaces the Console (M8). Astryx (React 19, pre-built StyleX CSS) in the theme's dark mode;
 * one section per hash, each loaded only when opened; Ctrl+K opens a palette to jump or act. Every value goes in as text
 * (React escapes it).
 */
import '@astryxdesign/theme-neutral/fonts.css';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './admin.css';
import { Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { InternationalizationProvider } from '@astryxdesign/core';
import { AppShell } from '@astryxdesign/core/AppShell';
import { BreadcrumbItem, Breadcrumbs } from '@astryxdesign/core/Breadcrumbs';
import { Button } from '@astryxdesign/core/Button';
import { LayerProvider } from '@astryxdesign/core/Layer';
import { SideNav, SideNavHeading, SideNavItem } from '@astryxdesign/core/SideNav';
import { Theme } from '@astryxdesign/core/theme';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import { House, Search } from 'lucide-react';
import { useDesk } from '../desk/bridge';
import { SECTIONS } from './sections';
import { Loading, usePhone } from './ui';

// loaded on the first Ctrl+K, so it costs nothing until then
const Palette = lazy(() => import('./palette'));
const AdminAsk = lazy(() => import('../desk/AdminAsk'));

// #access was its own section until brief 0035 T2 folded it into Module
const current = () => SECTIONS.find((s) => `#${s.id}` === (location.hash === '#access' ? '#modules' : location.hash)) ?? SECTIONS[0]!;

function App() {
  const [section, setSection] = useState(current);
  const [palette, setPalette] = useState<boolean | null>(null); // null: never opened yet
  const phone = usePhone();
  const { desk } = useDesk(); // in the PC app's window: the way back is the app, and the brain's questions are asked here
  const [menu, setMenu] = useState(false); // the side menu, as a drawer on a phone: closes when a section is picked
  useEffect(() => {
    const on = () => {
      setSection(current());
      setMenu(false);
    };
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener('hashchange', on);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener('keydown', key);
    };
  }, []);
  useEffect(() => void (document.title = `${section.label} · VEGAS`), [section]);
  const Page = section.page;
  return (
    <AppShell
      height="auto"
      contentPadding={4}
      mobileNav={{ isOpen: menu, onOpenChange: setMenu }}
      sideNav={
        <SideNav header={<SideNavHeading heading="VEGAS" subheading="Quản trị" headingHref="#today" />} footer={<SideNavItem label={desk ? 'Về VEGAS' : 'Về màn VEGAS'} icon={House} href={desk ? '/desk.html' : '/'} />} aria-label="Các mục">
          {SECTIONS.map((s) => (
            <SideNavItem key={s.id} label={s.label} icon={s.icon} href={`#${s.id}`} isSelected={s === section} />
          ))}
        </SideNav>
      }
    >
      <VStack gap={4}>
        <div className="admin-row admin-between">
          <Breadcrumbs label="Vị trí">
            <BreadcrumbItem href="#today">Quản trị</BreadcrumbItem>
            <BreadcrumbItem isCurrent>{section.label}</BreadcrumbItem>
          </Breadcrumbs>
          <Button label={phone ? 'Tìm' : 'Tìm nhanh · Ctrl K'} icon={<Search size={16} aria-hidden="true" />} variant="secondary" size="sm" onClick={() => setPalette(true)} />
        </div>
        <Heading level={1}>{section.label}</Heading>
        <Suspense fallback={<Loading />}>
          <Page key={section.id} />
        </Suspense>
      </VStack>
      {palette !== null && (
        <Suspense fallback={null}>
          <Palette isOpen={palette} onOpenChange={setPalette} />
        </Suspense>
      )}
      {desk && (
        <Suspense fallback={null}>
          <AdminAsk desk={desk} />
        </Suspense>
      )}
    </AppShell>
  );
}

createRoot(document.getElementById('root')!).render(
  <InternationalizationProvider locale="vi-VN">
    <Theme theme={neutralTheme} mode="dark">
      {/* toasts and dialogs draw in this layer */}
      <LayerProvider>
        <App />
      </LayerProvider>
    </Theme>
  </InternationalizationProvider>,
);
