import {useEffect, useState} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Button} from '@astryxdesign/core/Button';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {api} from '../api';
import {useNotify} from '../lib/notice';
import {errMsg} from './account/common';

const MAX = 1000;

export function FeedbackDialog({isOpen, onClose}: {isOpen: boolean; onClose: () => void}) {
  const [content, setContent] = useState('');
  const [contact, setContact] = useState('');
  const [busy, setBusy] = useState(false);
  const notify = useNotify();

  useEffect(() => {
    if (isOpen) return;
    setContent('');
    setContact('');
  }, [isOpen]);

  const submit = async () => {
    const text = content.trim();
    if (!text) return notify.error('请填写反馈内容');
    if ([...text].length > MAX) return notify.error(`反馈内容最多 ${MAX} 字`);
    setBusy(true);
    try {
      await api.feedback({content: text, contact: contact.trim() || undefined});
      notify.info('提交成功,感谢你的反馈!');
      onClose();
    } catch (e) {
      notify.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen={isOpen} onOpenChange={(o) => !o && onClose()} purpose="form" width={480}>
      <DialogHeader title="意见反馈" onOpenChange={(o) => !o && onClose()} />
      <VStack gap={3} padding={4}>
        <TextArea
          label="反馈内容"
          value={content}
          onChange={setContent}
          rows={6}
          maxLength={MAX}
          isRequired
          hasAutoFocus
          placeholder="请描述遇到的问题或改进建议"
        />
        <TextInput label="联系方式" isOptional value={contact} onChange={setContact} placeholder="邮箱或手机号,方便我们回复你" />
        <HStack justify="end" gap={2}>
          <Button label="取消" variant="ghost" onClick={onClose} />
          <Button label="提交" variant="primary" isLoading={busy} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  );
}
