import {Fragment} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {Divider} from '@astryxdesign/core/Divider';
import {Spinner} from '@astryxdesign/core/Spinner';
import type {ModelOption} from '../../types';
import {CopyButton} from './CopyButton';
import {PlainText} from './PlainText';

export interface ModelResult {
  phase: 'loading' | 'done' | 'error';
  text: string;
  error?: string;
}

interface Props {
  models: ModelOption[];
  results: Record<string, ModelResult | undefined>;
}

export function MultiModelResults({models, results}: Props) {
  return (
    <VStack gap={3}>
      {models.map((m, i) => {
        const r = results[m.id];
        return (
          <Fragment key={m.id}>
            {i > 0 && <Divider />}
            <VStack gap={1}>
              <HStack justify="between" align="center" gap={2}>
                <Text type="label" color="secondary">{m.name}</Text>
                <CopyButton text={r?.phase === 'done' ? r.text : ''} />
              </HStack>
              {r?.phase === 'loading' && <Spinner size="sm" />}
              {r?.phase === 'error' && <Text color="secondary">{r.error ?? '翻译失败'}</Text>}
              {r?.phase === 'done' && <PlainText text={r.text} />}
            </VStack>
          </Fragment>
        );
      })}
    </VStack>
  );
}
