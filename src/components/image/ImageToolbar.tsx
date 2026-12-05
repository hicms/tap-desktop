import {HStack} from '@astryxdesign/core/HStack';
import {Glyph} from '../../components/layout/Illustration';
import {Button} from '@astryxdesign/core/Button';
import {MoreMenu} from '@astryxdesign/core/MoreMenu';
import type {ViewMode} from '../../lib/render-overlay';
import type {DropdownMenuOption} from '@astryxdesign/core/DropdownMenu';
import {ViewToggle} from './ViewToggle';

interface Props {
  mode: ViewMode;
  onMode: (m: ViewMode) => void;
  hasTranslation: boolean;
  onReset: () => void;
  menu: DropdownMenuOption[];
  isIdle: boolean;
  onStart: () => void;
  canDownload: boolean;
  isExporting: boolean;
  onDownload: () => void;
}

/** Action row shown above the viewer once an image has been chosen. */
export function ImageToolbar({mode, onMode, hasTranslation, onReset, menu, isIdle, onStart, canDownload, isExporting, onDownload}: Props) {
  return (
    <HStack justify="between" align="center" wrap="wrap" gap={2}>
      <HStack gap={2} align="center">
        <Button label="重新选择" variant="ghost" size="sm" icon={<Glyph name="arrow-left" />} onClick={onReset} />
        <ViewToggle value={mode} onChange={onMode} isDisabled={!hasTranslation} />
      </HStack>
      <HStack gap={2} align="center">
        <MoreMenu label="更多操作" size="sm" alignment="end" items={menu} />
        {isIdle ? (
          <Button label="开始翻译" variant="primary" size="sm" onClick={onStart} />
        ) : (
          <Button label="下载译图" variant="primary" size="sm" isDisabled={!canDownload} isLoading={isExporting} onClick={onDownload} />
        )}
      </HStack>
    </HStack>
  );
}
