import type {ReactNode} from 'react';
import {useLocation} from 'react-router-dom';
import {Card} from '@astryxdesign/core/Card';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Divider} from '@astryxdesign/core/Divider';
import {Heading} from '@astryxdesign/core/Heading';
import {currentMode} from '../ModeNav';

/**
 * The one large card every translation mode lives in: the mode title with optional tools at the right, then the workspace.
 * The modes themselves are switched from the side navigation (see ModeNav).
 * By default the card is at least as tall as the window and grows with its content; `isFixedHeight` pins it to the window so the page never scrolls and the workspace has to scroll inside.
 */
export function WorkspaceCard({tools, children, isFixedHeight}: {tools?: ReactNode; children: ReactNode; isFixedHeight?: boolean}) {
  const {pathname} = useLocation();
  // 32px under the window buttons, 12px below, and a little slack.
  const h = 'calc(100vh - 48px)';
  return (
    <VStack gap={3}>
      <Card padding={0} width="100%">
        <VStack gap={0} height={isFixedHeight ? h : undefined} minHeight={isFixedHeight ? undefined : h}>
          <HStack align="center" justify="between" wrap="wrap" gap={3} paddingInline={4} paddingBlock={2}>
            <Heading level={2} weight="semibold">
              {currentMode(pathname)?.label}
            </Heading>
            <HStack align="center" gap={2}>
              {tools}
            </HStack>
          </HStack>
          <Divider />
          <StackItem size="fill">{children}</StackItem>
        </VStack>
      </Card>
    </VStack>
  );
}
