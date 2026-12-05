import {useEffect, useRef, useState} from 'react';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Markdown} from '@astryxdesign/core/Markdown';
import {api} from '../../api';
import {errorMessage, excerpt} from '../../lib/format';
import {useNotify} from '../../lib/notice';
import {CopyButton} from './CopyButton';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  text: string;
  to: string;
  engineId?: string;
}

export function ExplainDialog({isOpen, onClose, text, to, engineId}: Props) {
  const [md, setMd] = useState('');
  const [loading, setLoading] = useState(false);
  const notify = useNotify();
  const reqId = useRef(0);

  useEffect(() => {
    if (!isOpen || !text) return;
    const id = ++reqId.current;
    setMd('');
    setLoading(true);
    api.explain({text, to, engineId: engineId || undefined}).then(
      (r) => {
        if (reqId.current !== id) return;
        setMd(r.markdown);
        setLoading(false);
      },
      (e) => {
        if (reqId.current !== id) return;
        notify.error(errorMessage(e, 'AI 释义失败'));
        setLoading(false);
      },
    );
    return () => {
      reqId.current++;
    };
  }, [isOpen, text, to, engineId, notify]);

  return (
    <Dialog isOpen={isOpen} onOpenChange={(o) => !o && onClose()} width={640}>
      <DialogHeader title="AI 释义" subtitle={excerpt(text, 60)} onOpenChange={(o) => !o && onClose()} />
      <VStack gap={3} padding={4}>
        {loading && (
          <HStack gap={2} align="center" justify="center" padding={6}>
            <Spinner size="sm" />
            <Text color="secondary">正在生成释义…</Text>
          </HStack>
        )}
        {md && <Markdown headingLevelStart={3} density="compact" contentWidth="100%">{md}</Markdown>}
        {md && (
          <HStack justify="end">
            <CopyButton text={md} label="复制释义" />
          </HStack>
        )}
      </VStack>
    </Dialog>
  );
}
