import {useState} from 'react';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Button} from '@astryxdesign/core/Button';
import {TextInput} from '@astryxdesign/core/TextInput';
import {useNotify} from '../../lib/notice';
import {errMsg} from '../../lib/image-utils';

export function RenameDialog({initial, onClose, onSave}: {initial: string; onClose: () => void; onSave: (title: string) => Promise<void>}) {
  const [title, setTitle] = useState(initial);
  const [busy, setBusy] = useState(false);
  const notify = useNotify();
  const submit = async () => {
    const t = title.trim();
    if (!t) return notify.error('名称不能为空');
    setBusy(true);
    try {
      await onSave(t);
      onClose();
    } catch (e) {
      notify.error(errMsg(e));
      setBusy(false);
    }
  };
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} purpose="form" width={420}>
      <DialogHeader title="重命名" onOpenChange={(o) => !o && onClose()} />
      <VStack gap={3} padding={4}>
        <TextInput label="项目名称" value={title} onChange={setTitle} hasAutoFocus onEnter={() => void submit()} />
        <HStack justify="end" gap={2}>
          <Button label="取消" variant="ghost" onClick={onClose} />
          <Button label="保存" variant="primary" isLoading={busy} onClick={() => void submit()} />
        </HStack>
      </VStack>
    </Dialog>
  );
}
