/**
 * Cài đặt, the app's fourth screen (#cai-dat): what was the admin page (brief 0034). Its parts are built from Astryx
 * components (React 19, pre-built StyleX CSS) in the app's own colours, sizes and corners (admin.css). Loaded on the first
 * visit; each part only when opened. Every value goes in as text (React escapes it).
 */
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './admin.css';
import { Suspense } from 'react';
import { InternationalizationProvider } from '@astryxdesign/core';
import { LayerProvider } from '@astryxdesign/core/Layer';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import { GROUPS, SECTIONS, TECH, href, inMenu } from './sections';
import type { PageProps, Section } from './sections';
import { Loading } from './ui';

export default function Settings({ section, plantsOrDoors, ...live }: PageProps & { section: Section; plantsOrDoors: boolean }) {
  const Page = section.page;
  const links = (list: readonly Section[]) =>
    list.map((s) => (
      <a key={s.id} href={href(s)} aria-current={s === section ? 'page' : undefined}>
        {s.label}
      </a>
    ));
  const groups = GROUPS.map(([title, list]) => [title, list.filter((s) => s === section || inMenu(s, plantsOrDoors))] as const);
  return (
    <InternationalizationProvider locale="vi-VN">
      <Theme theme={neutralTheme} mode="system">
        {/* toasts and dialogs draw in this layer */}
        <LayerProvider>
          <div className="settings-screen">
            <nav aria-label="Các mục cài đặt">
              {groups.map(([title, list]) =>
                title === TECH ? (
                  // folded away until asked for, or until one of its parts is the one shown
                  <details key={title} open={list.includes(section) || undefined}>
                    <summary>{title}</summary>
                    {links(list)}
                  </details>
                ) : (
                  <div key={title}>
                    <h2>{title}</h2>
                    {links(list)}
                  </div>
                ),
              )}
            </nav>
            {/* on a phone the list is one line */}
            <select aria-label="Mục cài đặt" value={section.id} onChange={(e) => void (location.hash = href(SECTIONS.find((s) => s.id === e.target.value)!))}>
              {groups.map(([title, list]) => (
                <optgroup key={title} label={title}>
                  {list.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <div className="settings-part">
              <h1>{section === SECTIONS[0] ? 'Cài đặt' : section.label}</h1>
              <Suspense fallback={<Loading />}>
                <Page key={section.id} {...live} />
              </Suspense>
            </div>
          </div>
        </LayerProvider>
      </Theme>
    </InternationalizationProvider>
  );
}
