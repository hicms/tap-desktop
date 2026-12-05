import type {ReactNode, Ref} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {StackItem} from '@astryxdesign/core/Stack';

interface Props {
  header: ReactNode;
  footer?: ReactNode;
  /** The stretched area between header and footer; lets a child size itself to the free space. */
  contentRef?: Ref<HTMLElement>;
  /** Set false when the content sizes itself to the area (a fitted field scrolls on its own), so the area adds no second scrollbar. */
  isContentScrollable?: boolean;
  children: ReactNode;
}

/** One half of the translation workspace: controls on top, content in the middle (scrolls on its own), actions at the bottom. */
export function Pane({header, footer, contentRef, isContentScrollable = true, children}: Props) {
  return (
    <VStack height="100%">
      <HStack align="center" justify="between" wrap="wrap" gap={2} paddingInline={5} paddingBlock={3}>
        {header}
      </HStack>
      <StackItem size="fill" isScrollable ref={contentRef} style={isContentScrollable ? undefined : {overflow: 'hidden'}}>
        <VStack gap={3} paddingInline={5} paddingBlock={2}>
          {children}
        </VStack>
      </StackItem>
      {footer && (
        <HStack align="center" justify="between" wrap="wrap" gap={2} paddingInline={5} paddingBlock={3}>
          {footer}
        </HStack>
      )}
    </VStack>
  );
}
