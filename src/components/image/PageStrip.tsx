import {VStack} from '@astryxdesign/core/VStack';
import {List, ListItem} from '@astryxdesign/core/List';
import {Badge} from '@astryxdesign/core/Badge';
import {FileInput} from '@astryxdesign/core/FileInput';
import {Thumbnail} from '@astryxdesign/core/Thumbnail';
import type {GraphicPage} from '../../types';
import {IMAGE_ACCEPT} from '../../lib/image-utils';

type PageState = GraphicPage['status'] | 'processing';

const STATUS_BADGE: Partial<Record<PageState, {label: string; variant: 'success' | 'error' | 'info'}>> = {
  done: {label: '已译', variant: 'success'},
  failed: {label: '失败', variant: 'error'},
  processing: {label: '处理中', variant: 'info'},
};

interface Props {
  pages: GraphicPage[];
  current: number;
  processing: Record<string, boolean>;
  isUploading: boolean;
  onSelect: (index: number) => void;
  onAdd: (files: File[]) => void;
}

export function PageStrip({pages, current, processing, isUploading, onSelect, onAdd}: Props) {
  return (
    <VStack gap={2}>
      <FileInput
        label="添加图片"
        isLabelHidden
        isMultiple
        accept={IMAGE_ACCEPT}
        value={[]}
        placeholder="添加图片"
        isLoading={isUploading}
        onChange={(f) => onAdd(Array.isArray(f) ? f : f ? [f] : [])}
      />
      <List density="compact">
        {pages.map((p, i) => {
          const badge = STATUS_BADGE[processing[p.id] ? 'processing' : p.status];
          return (
            <ListItem
              key={p.id}
              label={`第 ${i + 1} 页`}
              startContent={<Thumbnail src={p.url} alt={`第 ${i + 1} 页`} />}
              endContent={badge ? <Badge label={badge.label} variant={badge.variant} /> : undefined}
              isSelected={i === current}
              onClick={() => onSelect(i)}
            />
          );
        })}
      </List>
    </VStack>
  );
}
