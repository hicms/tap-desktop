import {Button} from '@astryxdesign/core/Button';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {HStack} from '@astryxdesign/core/HStack';
import {VStack} from '@astryxdesign/core/VStack';
import {api} from '../../api';
import {useNotify} from '../../lib/notice';
import type {DocRecord} from '../../types';
import {DocOptions} from './DocOptions';
import {docTitle, errMsg} from './labels';
import {useDocOptions} from './useDocOptions';

interface Props {
  doc: DocRecord | null;
  onClose: () => void;
  onDone: (doc: DocRecord) => void;
}

function Form({doc, onClose, onDone}: Omit<Props, 'doc'> & {doc: DocRecord}) {
  const options = useDocOptions({from: doc.from, to: doc.to, model: doc.model, engine: doc.engineId ?? ''});
  const notify = useNotify();

  const submit = async () => {
    try {
      const o = await options.resolve();
      const r = await api.retranslateDoc(doc.id, {model: o.model, engineId: o.engineId, glossaryId: o.glossaryId, styleId: o.styleId, to: o.to});
      onDone(r.doc);
    } catch (e) {
      notify.error(`提交失败:${errMsg(e)}`);
    }
  };

  return (
    <>
      <DialogHeader title="重新翻译" subtitle={docTitle(doc)} onOpenChange={(o) => !o && onClose()} />
      <VStack gap={4} padding={4}>
        <DocOptions state={options} hideFrom />
        <HStack gap={2} justify="end">
          <Button label="取消" variant="ghost" onClick={onClose} />
          <Button label="开始重新翻译" variant="primary" clickAction={submit} />
        </HStack>
      </VStack>
    </>
  );
}

export function RetranslateDialog({doc, onClose, onDone}: Props) {
  return (
    <Dialog isOpen={!!doc} onOpenChange={(o) => !o && onClose()} width={640} purpose="form">
      {doc && <Form key={doc.id} doc={doc} onClose={onClose} onDone={onDone} />}
    </Dialog>
  );
}
