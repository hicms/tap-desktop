import {HStack} from '@astryxdesign/core/HStack';
import {Glyph} from '../../components/layout/Illustration';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Text} from '@astryxdesign/core/Text';
import type {ViewMode} from '../../lib/render-overlay';
import {ViewToggle} from './ViewToggle';

const ZOOMS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4];

interface Props {
  mode: ViewMode;
  onModeChange: (m: ViewMode) => void;
  hasTranslation: boolean;
  zoom: number | 'fit';
  onZoomChange: (z: number | 'fit') => void;
  fitScale: number;
  isDrawing: boolean;
  onDrawingChange: (v: boolean) => void;
}

export function ViewerToolbar({mode, onModeChange, hasTranslation, zoom, onZoomChange, fitScale, isDrawing, onDrawingChange}: Props) {
  const now = zoom === 'fit' ? fitScale : zoom;
  const step = (dir: 1 | -1) => {
    const next = dir > 0 ? ZOOMS.find((z) => z > now + 0.01) : [...ZOOMS].reverse().find((z) => z < now - 0.01);
    if (next) onZoomChange(next);
  };
  return (
    <HStack gap={3} wrap="wrap" align="center">
      <ViewToggle value={mode} onChange={onModeChange} isDisabled={!hasTranslation} />
      <HStack gap={0.5} align="center">
        <IconButton label="缩小" size="sm" variant="ghost" icon={<Glyph name="zoom-out" />} onClick={() => step(-1)} />
        <Text type="supporting" hasTabularNumbers>
          {Math.round(now * 100)}%
        </Text>
        <IconButton label="放大" size="sm" variant="ghost" icon={<Glyph name="zoom-in" />} onClick={() => step(1)} />
        <IconButton label="适应宽度" size="sm" variant={zoom === 'fit' ? 'secondary' : 'ghost'} icon={<Glyph name="fit" />} onClick={() => onZoomChange('fit')} />
        <Button label="100%" size="sm" variant="ghost" onClick={() => onZoomChange(1)} />
      </HStack>
      <Button label={isDrawing ? '取消框选' : '框选文字块'} size="sm" variant={isDrawing ? 'secondary' : 'ghost'} onClick={() => onDrawingChange(!isDrawing)} />
    </HStack>
  );
}
