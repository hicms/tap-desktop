import {VStack} from '@astryxdesign/core/VStack';
import {Text} from '@astryxdesign/core/Text';

/** Renders text line by line so line breaks survive without custom white-space styling. */
export function PlainText({text, type}: {text: string; type?: 'body' | 'large'}) {
  return (
    <VStack>
      {text.split('\n').map((line, i) => (
        <Text key={i} as="p" display="block" type={type} weight={type === 'large' ? 'normal' : undefined}>
          {/* A non-breaking space keeps blank lines from collapsing to zero height. */}
          {line || '\u00A0'}
        </Text>
      ))}
    </VStack>
  );
}
