import {useState, type KeyboardEvent} from 'react';
import {Skeleton} from '@astryxdesign/core/Skeleton';
import {Text} from '@astryxdesign/core/Text';
import {Tooltip} from '@astryxdesign/core/Tooltip';
import {VStack} from '@astryxdesign/core/VStack';
import {MultilineText} from './MultilineText';
import {ParagraphEditor} from './ParagraphEditor';

export type TextSize = 'sm' | 'base' | 'lg';

interface Props {
  text: string;
  size?: TextSize;
  /** Not translated yet and the document is still being processed. */
  isPending?: boolean;
  rows?: number;
  onSave: (value: string) => void;
}

export function EditableTranslation({text, size = 'base', isPending, rows = 3, onSave}: Props) {
  const [editing, setEditing] = useState(false);
  const hasText = text.trim().length > 0;

  if (editing) return <ParagraphEditor initial={text} rows={rows} onSave={onSave} onClose={() => setEditing(false)} />;

  if (!hasText && isPending) {
    return (
      <VStack gap={1}>
        <Skeleton height={16} />
        <Text type="supporting" size="xsm">翻译中…</Text>
      </VStack>
    );
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setEditing(true);
    }
  };

  return (
    <Tooltip content="点击编辑" placement="below">
      <VStack align="start" role="button" tabIndex={0} aria-label="点击编辑译文" onClick={() => setEditing(true)} onKeyDown={onKeyDown}>
        {hasText ? <MultilineText size={size}>{text}</MultilineText> : <Text size={size} color="placeholder">点击添加译文</Text>}
      </VStack>
    </Tooltip>
  );
}
