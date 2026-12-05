import {forwardRef, type ReactNode, type AnchorHTMLAttributes} from 'react';
import {Link as RouterLink} from 'react-router-dom';
import {Theme} from '@astryxdesign/core/theme';
import {LinkProvider} from '@astryxdesign/core/Link';
import {InternationalizationProvider} from '@astryxdesign/core/i18n';
import {LayerProvider} from '@astryxdesign/core/Layer';
import {ToastViewport} from '@astryxdesign/core/Toast';
import zhCN from '@astryxdesign/core/locales/zh-CN.generated.js';
import {themes, defaultThemeSlug} from '../astryx-themes';
import {AuthProvider} from './auth';
import {ConfigProvider} from './config';
import {EnginesProvider} from './engines';

const AppLink = forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement>>(function AppLink({href, ...rest}, ref) {
  const external = !href || /^(https?:|mailto:|tel:|\/api\/|\/files\/)/.test(href);
  if (external) return <a ref={ref} href={href} {...rest} />;
  return <RouterLink ref={ref} to={href} {...rest} />;
});

export function Providers({children}: {children: ReactNode}) {
  return (
    <InternationalizationProvider locale="zh-CN" messages={{'zh-CN': zhCN}}>
      <Theme theme={themes[defaultThemeSlug]}>
        <LinkProvider component={AppLink}>
          <LayerProvider>
            <ConfigProvider>
              <ToastViewport position="bottomEnd" inset={{bottom: 56}}>
                <AuthProvider>
                  <EnginesProvider>{children}</EnginesProvider>
                </AuthProvider>
              </ToastViewport>
            </ConfigProvider>
          </LayerProvider>
        </LinkProvider>
      </Theme>
    </InternationalizationProvider>
  );
}
