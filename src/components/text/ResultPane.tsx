import {useEffect, useState, type ReactNode, useRef} from 'react';
import {Glyph} from '../../components/layout/Illustration';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {Badge} from '@astryxdesign/core/Badge';
import {Spinner} from '@astryxdesign/core/Spinner';
import {TextArea} from '@astryxdesign/core/TextArea';
import type {ModelOption} from '../../types';
import {CopyButton} from './CopyButton';
import {MultiModelResults, type ModelResult} from './MultiModelResults';
import {useFillRows} from '../../lib/hooks';
import {Pane} from './Pane';
import {PlainText} from './PlainText';
import type {useFavorite} from './useFavorite';
import type {Out} from './useTextTranslation';

interface Props {
  header: ReactNode;
  out: Out;
  multi: boolean;
  models: ModelOption[];
  multiRes: Record<string, ModelResult | undefined>;
  isSpeaking: boolean;
  isSpeechSupported: boolean;
  onSpeak: () => void;
  onStopSpeak: () => void;
  favorite: ReturnType<typeof useFavorite>;
  onEdit: (value: string) => void;
  /** Adjust-translation mode is owned by the page so the toolbar can toggle it. */
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onFeedback: () => void;
  canExplain: boolean;
  onExplain: () => void;
}

export function ResultPane({header, out, multi, models, multiRes, isSpeaking, isSpeechSupported, onSpeak, onStopSpeak, favorite, onEdit, editing, onEditingChange, onFeedback, canExplain, onExplain}: Props) {
  const [editValue, setEditValue] = useState('');
  const editRef = useRef<HTMLTextAreaElement>(null);
  const contentRef = useRef<HTMLElement>(null);
  const editRows = useFillRows(contentRef, editRef, 6, editing);
  const busy = out.phase === 'loading';
  const hasOut = out.text.length > 0;
  const showMulti = multi && Object.keys(multiRes).length > 0;

  useEffect(() => {
    if (!hasOut || busy || multi) onEditingChange(false);
  }, [hasOut, busy, multi, onEditingChange]);

  useEffect(() => {
    if (!editing) return;
    onStopSpeak();
    setEditValue(out.text);
    // Only entering edit mode seeds the field; later streamed text must not overwrite typing.
  }, [editing]);

  const saveEdit = () => {
    onEdit(editValue);
    onEditingChange(false);
  };


  let footer: ReactNode;
  if (editing) {
    footer = (
      <>
        <Text color="secondary">译文调整</Text>
        <HStack gap={2}>
          <Button label="取消" variant="ghost" size="sm" onClick={() => onEditingChange(false)} />
          <Button label="保存调整" variant="secondary" size="sm" onClick={saveEdit} />
        </HStack>
      </>
    );
  } else if (!multi && (hasOut || canExplain)) {
    footer = (
      <>
        <HStack gap={1} align="center">
          <Button
            label={isSpeaking ? '停止朗读' : '朗读'}
            tooltip={isSpeechSupported ? undefined : '当前浏览器不支持朗读'}
            variant="ghost"
            size="sm"
            isDisabled={!isSpeechSupported || !hasOut || busy}
            icon={<Glyph name={isSpeaking ? 'mute' : 'volume'} />}
            onClick={onSpeak}
          />
          <CopyButton text={out.text} caption="复制" size="sm" />
          <Button
            label={favorite.isFav ? '已收藏' : '收藏'}
            variant="ghost"
            size="sm"
            isLoading={favorite.busy}
            isDisabled={!favorite.canFavorite}
            icon={<Glyph name={favorite.isFav ? 'star-fill' : 'star'} />}
            onClick={favorite.toggle}
          />
          {out.edited && <Badge label="已调整" variant="info" />}
        </HStack>
        <HStack gap={1} align="center">
          <Button label="AI 释义" variant="ghost" size="sm" icon={<Glyph name="sparkle" />} isDisabled={!canExplain} onClick={onExplain} />
          <Button label="翻译反馈" variant="ghost" size="sm" icon={<Glyph name="feedback" />} isDisabled={!hasOut} onClick={onFeedback} />
        </HStack>
      </>
    );
  }

  let body: ReactNode;
  if (showMulti) body = <MultiModelResults models={models} results={multiRes} />;
  else if (editing) body = <TextArea label="调整译文" isLabelHidden ref={editRef} size="lg" rows={editRows} value={editValue} onChange={setEditValue} hasAutoFocus />;
  else if (hasOut) body = <PlainText text={out.text} type="large" />;
  else if (!busy) {
    body = (
      <Text type="large" weight="normal" color="placeholder">
        {multi ? '所有可用模型的译文将并排显示在这里' : '翻译结果将显示在这里'}
      </Text>
    );
  }

  return (
    <Pane header={header} footer={footer} contentRef={contentRef}>
      {body}
      {busy && <Spinner size="sm" />}
    </Pane>
  );
}
