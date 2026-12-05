import type {ReactNode} from 'react';
import {Center} from '@astryxdesign/core/Center';
import {VStack} from '@astryxdesign/core/VStack';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';

interface Props {
  visual: ReactNode;
  title: ReactNode;
  hint?: ReactNode;
  /** Extra content under the hint (inputs, option rows, banners). */
  children?: ReactNode;
}

/** Artwork, big title and small hint, stacked and centered. */
export function HeroText({visual, title, hint}: Omit<Props, 'children'>) {
  return (
    <VStack align="center" gap={4}>
      {visual}
      <VStack align="center" gap={2}>
        <Heading level={2}>{title}</Heading>
        {hint && (
          <Text type="supporting" color="placeholder">
            {hint}
          </Text>
        )}
      </VStack>
    </VStack>
  );
}

/** Centered empty-state style entry block used by every upload/entry page. */
export function Hero({visual, title, hint, children}: Props) {
  return (
    <Center height="100%" minHeight="calc(100vh - 200px)" padding={8}>
      <VStack align="center" gap={4} maxWidth={720} width="100%">
        <HeroText visual={visual} title={title} hint={hint} />
        {children}
      </VStack>
    </Center>
  );
}
