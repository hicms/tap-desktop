import type {ComponentProps} from 'react';
import {Text} from '@astryxdesign/core/Text';

type Props = Pick<ComponentProps<typeof Text>, 'children' | 'size' | 'color'>;

/** Text has no white-space prop, so line breaks of the source are kept with the one inline style. */
export function MultilineText(props: Props) {
  return <Text {...props} style={{whiteSpace: 'pre-wrap'}} />;
}
