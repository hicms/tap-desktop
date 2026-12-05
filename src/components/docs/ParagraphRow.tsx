import {memo} from 'react';
import {Glyph} from '../../components/layout/Illustration';
import {Divider} from '@astryxdesign/core/Divider';
import {HStack} from '@astryxdesign/core/HStack';
import {Grid} from '@astryxdesign/core/Grid';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import type {Paragraph} from '../../types';
import {EditableTranslation, type TextSize} from './EditableTranslation';
import {MultilineText} from './MultilineText';

export type ViewMode = 'bilingual' | 'translated' | 'source' | 'split';

interface Props {
  p: Paragraph;
  mode: ViewMode;
  size: TextSize;
  isPending: boolean;
  isCopied: boolean;
  isSpeaking: boolean;
  canSpeak: boolean;
  onSave: (index: number, value: string) => void;
  onCopy: (index: number, text: string) => void;
  onSpeak: (index: number, text: string, side: 'src' | 'dst') => void;
}

export const ParagraphRow = memo(function ParagraphRow({p, mode, size, isPending, isCopied, isSpeaking, canSpeak, onSave, onCopy, onSpeak}: Props) {
  const side: 'src' | 'dst' = mode === 'source' ? 'src' : 'dst';
  const actionText = side === 'src' ? p.src : p.dst;
  const save = (v: string) => onSave(p.index, v);

  const src = <MultilineText size={size} color={mode === 'bilingual' ? 'secondary' : 'primary'}>{p.src}</MultilineText>;
  const dst = <EditableTranslation text={p.dst} size={size} isPending={isPending} onSave={save} />;

  let content;
  if (mode === 'bilingual') {
    content = (
      <VStack gap={1.5}>
        {src}
        {dst}
      </VStack>
    );
  } else if (mode === 'translated') content = dst;
  else if (mode === 'source') content = src;
  else {
    content = (
      <Grid columns={2} gap={6}>
        {src}
        {dst}
      </Grid>
    );
  }

  return (
    <VStack gap={2} paddingBlockStart={4}>
      {p.meta?.time && <Text type="supporting" size="xsm">{p.meta.time}</Text>}
      {content}
      {actionText.trim() && (
        <HStack gap={0.5} justify={mode === 'split' ? 'end' : 'start'}>
          <IconButton
            label="复制"
            tooltip={isCopied ? '已复制' : '复制'}
            variant="ghost"
            size="sm"
            icon={<Glyph name={isCopied ? 'check' : 'copy'} />}
            onClick={() => onCopy(p.index, actionText)}
          />
          {canSpeak && (
            <IconButton
              label="朗读"
              tooltip={isSpeaking ? '停止朗读' : '朗读'}
              variant="ghost"
              size="sm"
              icon={<Glyph name={isSpeaking ? 'mute' : 'volume'} />}
              onClick={() => onSpeak(p.index, actionText, side)}
            />
          )}
        </HStack>
      )}
      <Divider />
    </VStack>
  );
});
