import {useEffect} from 'react';
import {useLocation} from 'react-router-dom';
import {HStack} from '@astryxdesign/core/HStack';
import {VStack} from '@astryxdesign/core/VStack';
import {Text} from '@astryxdesign/core/Text';
import {Link} from '@astryxdesign/core/Link';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {useToast} from '@astryxdesign/core/Toast';
import {Illustration} from './Illustration';

const DISMISSED_KEY = 'yiyi_promo_dismissed';
const WORKSPACE_ROUTES = ['/', '/document', '/pdf_trans', '/image', '/graphic', '/video'];

/** A dismissible promo chip at the bottom-right corner; it never takes part in the page layout, so small windows keep the whole workspace in view. */
export function PromoToast() {
  const showToast = useToast();
  const {pathname} = useLocation();
  const onWorkspace = WORKSPACE_ROUTES.includes(pathname);

  useEffect(() => {
    if (!onWorkspace || localStorage.getItem(DISMISSED_KEY)) return;
    let dismiss: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      dismiss = showToast({
        body: '一站翻译文档、PDF、图片',
        uniqueID: 'promo',
        isAutoHide: false,
        onHide: (reason) => {
          if (reason === 'manual') localStorage.setItem(DISMISSED_KEY, '1');
        },
        renderContent: ({body, dismiss: close}) => (
          <HStack gap={3} align="center">
            <HStack gap={0}>
              <Illustration src="/illustrations/doc-word.png" width={32} height={32} />
              <Illustration src="/illustrations/doc-pdf.png" width={32} height={32} />
              <Illustration src="/illustrations/doc-xls.png" width={32} height={32} />
            </HStack>
            <VStack gap={0}>
              <Text weight="medium">{body}</Text>
              <Link href="/document" size="sm" onClick={close}>
                立即体验
              </Link>
            </VStack>
            <IconButton label="关闭" variant="ghost" size="sm" icon={<Icon icon="close" />} onClick={close} />
          </HStack>
        ),
      });
    }, 800);
    return () => {
      window.clearTimeout(timer);
      dismiss?.();
    };
  }, [onWorkspace, showToast]);

  return null;
}
