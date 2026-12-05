import type {ReactNode} from 'react';
import {SideNav, SideNavItem} from '@astryxdesign/core/SideNav';
import {Illustration} from './layout/Illustration';

export const MODES = [
  {value: '/', label: '文字翻译', icon: 'tab-text'},
  {value: '/document', label: '文档翻译', icon: 'tab-doc'},
  {value: '/pdf_trans', label: 'PDF/网页', icon: 'tab-link'},
  {value: '/image', label: '图片翻译', icon: 'tab-image'},
  {value: '/graphic', label: '图文翻译', icon: 'tab-graphic'},
  {value: '/video', label: '字幕翻译', icon: 'tab-subtitle'},
];

export function currentMode(pathname: string) {
  return MODES.find((m) => (m.value === '/' ? pathname === '/' : pathname.startsWith(m.value)));
}

/** Left-hand mode switcher shown beside every translation workspace. */
export function ModeNav({pathname, header, footer}: {pathname: string; header?: ReactNode; footer?: ReactNode}) {
  const current = currentMode(pathname)?.value;
  return (
    <SideNav aria-label="翻译模式" header={header} footer={footer}>
      {MODES.map((m) => {
        const icon = <Illustration src={`/illustrations/${m.icon}.png`} width={36} height={36} />;
        return <SideNavItem key={m.value} label={m.label} href={m.value} size="lg" icon={icon} selectedIcon={icon} isSelected={m.value === current} />;
      })}
    </SideNav>
  );
}
