import {useEffect, useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {HStack} from '@astryxdesign/core/HStack';
import {Selector} from '@astryxdesign/core/Selector';
import {TextInput} from '@astryxdesign/core/TextInput';
import {VStack} from '@astryxdesign/core/VStack';
import {api} from '../../api';
import {errorMessage} from '../../lib/format';
import {useNotify} from '../../lib/notice';
import type {Glossary} from '../../types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  glossaries: Glossary[];
  defaultGlossaryId: string;
  initialSrc: string;
  onAdded: () => void;
}

/** Adds one source/target term pair to one of the user's glossaries. */
export function AddTermDialog({isOpen, onClose, glossaries, defaultGlossaryId, initialSrc, onAdded}: Props) {
  const notify = useNotify();
  const [picked, setPicked] = useState('');
  const [src, setSrc] = useState('');
  const [dst, setDst] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSrc(initialSrc);
    setDst('');
    setPicked('');
  }, [isOpen]); // reseed on open only; a refreshed glossary list must not reset typed values

  const noGlossary = glossaries.length === 0;
  useEffect(() => {
    if (isOpen && noGlossary) notify.info('还没有术语库:请先在「术语库」页面新建一个术语库,再回来添加术语。');
  }, [isOpen, noGlossary, notify]);

  const glossaryId = [picked, defaultGlossaryId].find((id) => glossaries.some((g) => g.id === id)) ?? glossaries[0]?.id ?? '';

  const submit = async () => {
    if (!glossaryId) return notify.error('请选择术语库');
    if (!src.trim() || !dst.trim()) return notify.error('原文术语和译文术语都不能为空');
    setBusy(true);
    try {
      await api.addGlossaryEntry(glossaryId, {src: src.trim(), dst: dst.trim()});
      notify.info('术语已添加');
      onAdded();
      onClose();
    } catch (e) {
      notify.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen={isOpen} onOpenChange={(o) => !o && onClose()} purpose="form" width={440}>
      <DialogHeader title="添加术语" onOpenChange={(o) => !o && onClose()} />
      <VStack gap={3} padding={4}>
        {!noGlossary && (
          <>
            <Selector
              label="术语库"
              options={glossaries.map((g) => ({value: g.id, label: g.name}))}
              value={glossaryId}
              onChange={setPicked}
            />
            <TextInput label="原文术语" value={src} onChange={setSrc} hasAutoFocus />
            <TextInput label="译文术语" value={dst} onChange={setDst} />
          </>
        )}
        <HStack justify="end" gap={2}>
          <Button label="取消" variant="ghost" onClick={onClose} />
          {glossaries.length > 0 && <Button label="添加" variant="primary" isLoading={busy} onClick={submit} />}
        </HStack>
      </VStack>
    </Dialog>
  );
}
