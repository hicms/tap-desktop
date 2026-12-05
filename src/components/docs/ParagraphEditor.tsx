import {useState, type KeyboardEvent} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {VStack} from '@astryxdesign/core/VStack';

interface Props {
  initial: string;
  rows?: number;
  onSave: (value: string) => void;
  onClose: () => void;
}

export function ParagraphEditor({initial, rows = 3, onSave, onClose}: Props) {
  const [value, setValue] = useState(initial);

  const save = () => {
    if (value !== initial) onSave(value);
    onClose();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      save();
    }
  };

  return (
    <VStack gap={2} onKeyDown={onKeyDown}>
      <TextArea label="编辑译文" isLabelHidden value={value} onChange={setValue} rows={rows} hasAutoFocus />
      <HStack gap={2} align="center">
        <Button label="保存" size="sm" variant="primary" onClick={save} />
        <Button label="取消" size="sm" variant="ghost" onClick={onClose} />
        <Text type="supporting" size="xsm">Ctrl+Enter 保存,Esc 取消</Text>
      </HStack>
    </VStack>
  );
}
