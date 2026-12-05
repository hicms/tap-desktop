import {useState, type ReactNode} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {HStack} from '@astryxdesign/core/HStack';
import {VStack} from '@astryxdesign/core/VStack';
import {api} from '../../api';
import {useAuth} from '../../auth';
import {useNotify} from '../../lib/notice';
import type {DocRecord} from '../../types';
import {FilePicker} from '../layout/FilePicker';
import {Hero} from '../layout/Hero';
import {UploadHero} from '../layout/UploadHero';
import {DocOptions} from './DocOptions';
import {errMsg, validateFile} from './labels';
import {useDocOptions} from './useDocOptions';

interface Props {
  label: string;
  /** Artwork above the title. */
  visual: ReactNode;
  title: string;
  hint: string;
  exts: string[];
  maxBytes: number;
  onCreated: (doc: DocRecord) => void;
  /** Called when a valid file gets picked. */
  onPick?: (file: File) => void;
}

/** Click-or-drop entry block; once a file is picked it turns into the options + start step. */
export function DocUpload({label, visual, title, hint, exts, maxBytes, onCreated, onPick}: Props) {
  const {requireLogin} = useAuth();
  const options = useDocOptions();
  const [file, setFile] = useState<File | null>(null);
  const notify = useNotify();

  const onFiles = (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const err = validateFile(f, exts, maxBytes);
    if (err) return notify.error(`无法翻译该文件:${err}`);
    setFile(f);
    onPick?.(f);
  };

  const submit = async () => {
    if (!file || !requireLogin()) return;
    try {
      const o = await options.resolve();
      const r = await api.createDoc(file, o);
      setFile(null);
      onCreated(r.doc);
    } catch (e) {
      notify.error(`无法翻译该文件:${errMsg(e)}`);
    }
  };

  return (
    <FilePicker label={label} accept={exts.map((e) => '.' + e).join(',')} onFiles={onFiles}>
      {(open) =>
        file ? (
          <Hero visual={visual} title={file.name} hint="已选择文件,设置翻译选项后开始翻译">
            <VStack gap={4} align="center" width="100%">
              <DocOptions state={options} />
              <HStack gap={2}>
                <Button label="重新选择" variant="secondary" size="lg" onClick={open} />
                <Button label="开始翻译" variant="primary" size="lg" clickAction={submit} />
              </HStack>
            </VStack>
          </Hero>
        ) : (
          <UploadHero visual={visual} title={title} hint={hint} label={label} onOpen={open} onDropFiles={onFiles} />
        )
      }
    </FilePicker>
  );
}
