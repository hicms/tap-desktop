import {lazy, Suspense, useEffect, useState} from 'react';
import {Navigate, Route, Routes, useLocation, useNavigate} from 'react-router-dom';
import {AppShell} from '@astryxdesign/core/AppShell';
import {TopNav, TopNavHeading} from '@astryxdesign/core/TopNav';
import {SideNav, SideNavHeading, SideNavItem} from '@astryxdesign/core/SideNav';
import {Layout, LayoutContent} from '@astryxdesign/core/Layout';
import {ScrollableArea} from '@astryxdesign/core/ScrollableArea';
import {VStack} from '@astryxdesign/core/VStack';
import {Item} from '@astryxdesign/core/Item';
import {Card} from '@astryxdesign/core/Card';
import {Button} from '@astryxdesign/core/Button';
import {Avatar} from '@astryxdesign/core/Avatar';
import {Text} from '@astryxdesign/core/Text';
import {Spinner} from '@astryxdesign/core/Spinner';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {useAuth} from './auth';
import {FeedbackDialog} from './components/FeedbackDialog';
import {Illustration, Glyph, type GlyphName} from './components/layout/Illustration';
import {PromoToast} from './components/layout/PromoToast';
import {AboutDialog} from './components/layout/SiteChrome';
import {ModeNav} from './components/ModeNav';
import {isDesktop, TitleBar} from './components/layout/TitleBar';
import {releaseSplash} from './splash';

const TextTranslate = lazy(() => import('./pages/TextTranslate'));
const DocTranslate = lazy(() => import('./pages/DocTranslate'));
const PdfLink = lazy(() => import('./pages/PdfLink'));
const ImageTranslate = lazy(() => import('./pages/ImageTranslate'));
const GraphicList = lazy(() => import('./pages/GraphicList'));
const GraphicEditor = lazy(() => import('./pages/GraphicEditor'));
const SubtitleTranslate = lazy(() => import('./pages/SubtitleTranslate'));
const Reader = lazy(() => import('./pages/Reader'));
const Glossaries = lazy(() => import('./pages/Glossaries'));
const Styles = lazy(() => import('./pages/Styles'));
const History = lazy(() => import('./pages/History'));
const Favorites = lazy(() => import('./pages/Favorites'));
const Settings = lazy(() => import('./pages/Settings'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));

const ACCOUNT_NAV: {href: string; label: string; icon: GlyphName}[] = [
  {href: '/history', label: '翻译历史', icon: 'clock'},
  {href: '/favorite', label: '我的收藏', icon: 'star'},
  {href: '/glossarys', label: '术语库', icon: 'glossary'},
  {href: '/trans_styles', label: '翻译风格', icon: 'sparkle'},
  {href: '/setting', label: '账号设置', icon: 'settings'},
];

type ChromeProps = {onAbout: () => void; onFeedback: () => void};

/** Account menu, or the login button when signed out. It sits at the bottom of the side navigation, and in the top bar on pages that have no side navigation. */
function UserMenu({onAbout, onFeedback, isSide}: ChromeProps & {isSide?: boolean}) {
  const {user, openLogin, logout} = useAuth();
  const navigate = useNavigate();
  if (!user) return <Button label="登录 / 注册" variant="primary" width={isSide ? '100%' : undefined} onClick={openLogin} />;
  return (
    <DropdownMenu
      hasChevron={false}
      placement={isSide ? 'above' : 'below'}
      alignment={isSide ? 'start' : 'end'}
      renderTrigger={(props) =>
        isSide ? (
          <Item
            ref={props.ref}
            id={props.id}
            onClick={(e) => props.onClick(e as React.MouseEvent<HTMLElement>)}
            density="compact"
            label={user.nickname}
            description={user.account}
            startContent={<Avatar name={user.nickname} size="md" tooltip={false} />}
            endContent={<Glyph name="more" />}
            style={{backgroundColor: 'var(--color-background-surface)', borderRadius: 'var(--radius-container)', boxShadow: '0 1px 4px rgba(31, 35, 41, 0.06)'}}
          />
        ) : (
          <Button {...props} variant="ghost" label={user.nickname} icon={<Avatar name={user.nickname} size="sm" />} />
        )
      }
      items={[
        {label: '账号设置', icon: <Glyph name="settings" />, onClick: () => navigate('/setting')},
        {label: '关于云译', icon: <Glyph name="info" />, onClick: onAbout},
        {label: '意见反馈', icon: <Glyph name="comment" />, onClick: onFeedback},
        {type: 'divider'},
        {
          label: '退出登录',
          variant: 'destructive',
          onClick: async () => {
            await logout();
            navigate('/');
          },
        },
      ]}
    />
  );
}

const brandIcon = <Illustration src="/illustrations/logo.png" width={28} height={28} />;

function SideBrand() {
  return <SideNavHeading icon={brandIcon} heading="云译" headingHref="/" />;
}

function AccountNav({pathname, ...chrome}: {pathname: string} & ChromeProps) {
  return (
    <SideNav aria-label="账号导航" header={<SideBrand />} footer={<UserMenu {...chrome} isSide />}>
      <SideNavItem label="返回翻译" href="/" icon={<Glyph name="arrow-left" />} />
      {ACCOUNT_NAV.map((n) => (
        <SideNavItem key={n.href} label={n.label} href={n.href} icon={<Glyph name={n.icon} />} isSelected={pathname.startsWith(n.href)} />
      ))}
    </SideNav>
  );
}

/** Top bar for the pages that have no side navigation (reader, editor, password reset). */
function Header(chrome: ChromeProps) {
  return <TopNav label="顶部导航" heading={<TopNavHeading logo={brandIcon} heading="云译" headingHref="/" />} endContent={<UserMenu {...chrome} />} />;
}

const WIDE_ROUTES = ['/read/', '/preview/', '/graphic/'];
const ACCOUNT_WIDTH = 960;
const WORKSPACE_ROUTES = ['/', '/document', '/pdf_trans', '/image', '/graphic', '/video'];

/**
 * Account pages sit in one white bordered card, like the workspace card on the translation pages.
 * The card fills the window and scrolls its own content, so a long page never adds a scrollbar to the
 * window itself (that would narrow the card and make it jump when switching between short and long pages).
 */
function PageCard({isCard, children}: {isCard: boolean; children: React.ReactNode}) {
  return isCard ? (
    <Card padding={0} width="100%" height="100%">
      <ScrollableArea label="页面内容" height="100%" padding={8}>
        {children}
      </ScrollableArea>
    </Card>
  ) : (
    <>{children}</>
  );
}

/** Sits beside the routes inside their Suspense boundary, so it only mounts once the first page's chunk has loaded. */
function SplashRelease() {
  useEffect(releaseSplash, []);
  return null;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<TextTranslate />} />
      <Route path="/document" element={<DocTranslate />} />
      <Route path="/pdf_trans" element={<PdfLink />} />
      <Route path="/image" element={<ImageTranslate />} />
      <Route path="/graphic" element={<GraphicList />} />
      <Route path="/graphic/:id" element={<GraphicEditor />} />
      <Route path="/video" element={<SubtitleTranslate />} />
      <Route path="/read/:id" element={<Reader />} />
      <Route path="/preview/:id" element={<Reader />} />
      <Route path="/glossarys" element={<Glossaries />} />
      <Route path="/trans_styles" element={<Styles />} />
      <Route path="/history" element={<History />} />
      <Route path="/favorite" element={<Favorites />} />
      <Route path="/setting" element={<Settings />} />
      <Route path="/forget-password" element={<ForgotPassword />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  const {pathname} = useLocation();
  const [feedback, setFeedback] = useState(false);
  const [about, setAbout] = useState(false);
  const isAccount = ACCOUNT_NAV.some((n) => pathname.startsWith(n.href));
  const isWide = WIDE_ROUTES.some((p) => pathname.startsWith(p));
  const isWorkspace = WORKSPACE_ROUTES.includes(pathname);
  const hasSideNav = isAccount || isWorkspace;
  const chrome = {onAbout: () => setAbout(true), onFeedback: () => setFeedback(true)};
  const contentWidth = isWide || isWorkspace ? undefined : ACCOUNT_WIDTH;
  return (
    <>
      <AppShell variant="wash" topNav={hasSideNav ? undefined : <Header {...chrome} />} sideNav={isAccount ? <AccountNav pathname={pathname} {...chrome} /> : isWorkspace ? <ModeNav pathname={pathname} header={<SideBrand />} footer={<UserMenu {...chrome} isSide />} /> : undefined}>
        <Layout
          height={isAccount ? 'fill' : 'auto'}
          padding={isWorkspace ? 0 : 6}
          contentWidth={contentWidth}
          content={
            <LayoutContent isScrollable={!isAccount} padding={0}>
              <VStack
                height={isAccount ? '100%' : undefined}
                paddingInline={hasSideNav ? 3 : 0}
                paddingBlockStart={isWorkspace ? 8 : isAccount ? 3 : 0}
                paddingBlockEnd={isWorkspace || isAccount ? 3 : 0}
              >
                <PageCard isCard={isAccount}>
                  <Suspense fallback={<Spinner label="加载中" />}>
                    <AppRoutes />
                    <SplashRelease />
                  </Suspense>
                </PageCard>
              </VStack>
            </LayoutContent>
          }
        />
        <AboutDialog isOpen={about} onOpenChange={setAbout} />
        <FeedbackDialog isOpen={feedback} onClose={() => setFeedback(false)} />
        <PromoToast />
      </AppShell>
      {isDesktop && <TitleBar />}
    </>
  );
}
