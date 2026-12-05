import {useRef, type ReactNode, type RefObject} from 'react';
import {Glyph} from '../../components/layout/Illustration';
import {HStack} from '@astryxdesign/core/HStack';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {CopyButton} from './CopyButton';
import {Pane} from './Pane';
import {useFillRows} from '../../lib/hooks';

interface Props {
  /** Language pickers shown on the left of the pane header. */
  languageBar: ReactNode;
  text: string;
  onText: (value: string) => void;
  maxLength: number;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  isSpeaking: boolean;
  isSpeechSupported: boolean;
  onSpeak: () => void;
  onPaste: () => void;
  onClear: () => void;
}

export function SourcePane({languageBar, text, onText, maxLength, inputRef, isSpeaking, isSpeechSupported, onSpeak, onPaste, onClear}: Props) {
  const contentRef = useRef<HTMLElement>(null);
  const rows = useFillRows(contentRef, inputRef, 3);
  return (
    <Pane
      contentRef={contentRef}
      isContentScrollable={false}
      header={
        <>
            <HStack gap={1} align="center">
              {languageBar}
            </HStack>
            {text && <IconButton label="清空" tooltip="清空" variant="ghost" size="sm" icon={<Glyph name="close" />} onClick={onClear} />}
        </>
      }
      footer={
        <>
        <HStack gap={1} align="center">
          {!text && <Button label="粘贴" variant="secondary" icon={<Glyph name="paste" size={24} />} onClick={onPaste} />}
          {text && (
            <>
              <Button
                label={isSpeaking ? '停止朗读' : '朗读'}
                tooltip={isSpeechSupported ? undefined : '当前浏览器不支持朗读'}
                variant="ghost"
                size="sm"
                isDisabled={!isSpeechSupported}
                icon={<Glyph name={isSpeaking ? 'mute' : 'volume'} />}
                onClick={onSpeak}
              />
              <CopyButton text={text} caption="复制" size="sm" />
            </>
          )}
        </HStack>
        <Text type="supporting">
          {text.length.toLocaleString()}/{maxLength.toLocaleString()}
        </Text>
        </>
      }
    >
      <TextArea
        ref={inputRef}
        label="原文"
        isLabelHidden
        placeholder="请输入要翻译的文字或网址"
        size="lg"
        rows={rows}
        value={text}
        onChange={onText}
        htmlMaxLength={maxLength}
        hasAutoFocus
        hasSpellCheck={false}
      />
    </Pane>
  );
}
