import {useEffect, useRef, useState} from 'react';
import {Glyph} from '../../components/layout/Illustration';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Card} from '@astryxdesign/core/Card';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Button} from '@astryxdesign/core/Button';
import {Spinner} from '@astryxdesign/core/Spinner';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import type {Region} from '../../types';
import {copyText} from '../../lib/image-utils';

export interface RegionListProps {
  regions: Region[];
  selected?: number | null;
  onSelect?: (i: number | null) => void;
  onChange: (index: number, patch: Partial<Region>) => void;
  onDelete: (index: number) => void;
  onRetranslate?: (index: number) => void;
  /** Indices currently being (re)translated. */
  busy?: ReadonlySet<number>;
  isSrcEditable?: boolean;
  emptyText?: string;
}

/** 面板约 360px 宽,每行约 38 个半角字符(全角算 2);TextArea 没有自动增高,按内容估出行数,最多 4 行。 */
function rowsFor(text: string): number {
  let lines = 0;
  for (const part of text.split('\n')) {
    let units = 0;
    for (const ch of part) units += ch.charCodeAt(0) > 0x2e80 ? 2 : 1;
    lines += Math.max(1, Math.ceil(units / 38));
  }
  return Math.min(4, lines);
}

function CopyButton({text, label}: {text: string; label: string}) {
  const [done, setDone] = useState(false);
  return (
    <IconButton
      label={label}
      size="sm"
      variant="ghost"
      icon={<Glyph name={done ? 'check' : 'copy'} />}
      isDisabled={!text}
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }
      }}
    />
  );
}

/** Scrolls with its nearest scrollable ancestor; the caller decides the height. */
export function RegionList(props: RegionListProps) {
  const {regions, selected, onSelect, onChange, onDelete, onRetranslate, busy, isSrcEditable, emptyText = '没有识别到文字块'} = props;
  const itemRefs = useRef(new Map<number, HTMLElement>());

  useEffect(() => {
    if (selected != null) itemRefs.current.get(selected)?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
  }, [selected]);

  if (!regions.length) return <EmptyState isCompact title={emptyText} />;

  return (
    <VStack gap={1.5}>
      {regions.map((r, i) => (
        <VStack
          key={i}
          ref={(el: HTMLElement | null) => {
            if (el) itemRefs.current.set(i, el);
            else itemRefs.current.delete(i);
          }}
        >
          <Card padding={2} variant={selected === i ? 'blue' : 'default'}>
            <VStack gap={1}>
              <HStack justify="between" align="center" gap={1}>
                <Text type="supporting" weight="semibold">
                  {'#' + (i + 1)}
                </Text>
                {isSrcEditable ? null : (
                  <StackItem size="fill">
                    <Text type="supporting" maxLines={2}>
                      {r.src}
                    </Text>
                  </StackItem>
                )}
                <HStack gap={0} align="center">
                  {busy?.has(i) ? <Spinner size="sm" /> : null}
                  {onRetranslate ? (
                    <Button label="重译" size="sm" variant="ghost" isDisabled={busy?.has(i) || !r.src.trim()} onClick={() => onRetranslate(i)} />
                  ) : null}
                  <CopyButton text={r.dst} label="复制译文" />
                  <IconButton label="删除此文字块" size="sm" variant="ghost" icon={<Glyph name="close" />} onClick={() => onDelete(i)} />
                </HStack>
              </HStack>
              {isSrcEditable ? (
                <TextArea
                  label="原文"
                  isLabelHidden
                  size="sm"
                  rows={rowsFor(r.src)}
                  value={r.src}
                  placeholder="原文"
                  onFocus={() => onSelect?.(i)}
                  onChange={(v) => onChange(i, {src: v})}
                />
              ) : null}
              <TextArea
                label="译文"
                isLabelHidden
                size="sm"
                rows={rowsFor(r.dst)}
                value={r.dst}
                placeholder="译文"
                onFocus={() => onSelect?.(i)}
                onChange={(v) => onChange(i, {dst: v})}
              />
            </VStack>
          </Card>
        </VStack>
      ))}
    </VStack>
  );
}
