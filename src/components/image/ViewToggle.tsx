import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import type {ViewMode} from '../../lib/render-overlay';

export function ViewToggle({value, onChange, isDisabled}: {value: ViewMode; onChange: (v: ViewMode) => void; isDisabled?: boolean}) {
  return (
    <SegmentedControl label="查看方式" size="sm" value={value} onChange={(v) => onChange(v as ViewMode)} isDisabled={isDisabled}>
      <SegmentedControlItem value="original" label="原图" />
      <SegmentedControlItem value="translated" label="译图" />
      <SegmentedControlItem value="compare" label="对比" />
    </SegmentedControl>
  );
}
