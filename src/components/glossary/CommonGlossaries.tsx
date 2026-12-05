import {useState} from 'react';
import {Glyph} from '../../components/layout/Illustration';
import {VStack} from '@astryxdesign/core/VStack';
import {Heading} from '@astryxdesign/core/Heading';
import {IconButton} from '@astryxdesign/core/IconButton';
import {List, ListItem} from '@astryxdesign/core/List';
import {Spinner} from '@astryxdesign/core/Spinner';
import {useToast} from '@astryxdesign/core/Toast';
import {api} from '../../api';
import {langName, useConfig} from '../../config';
import type {Glossary} from '../../types';
import {useErrorToast, errMsg, useLoad} from '../account/common';

/** Built-in glossaries; adding one copies it into the user's own list, where it can be edited freely. */
export function CommonGlossaries({existing, onAdded}: {existing: string[]; onAdded: (g: Glossary) => void}) {
  const {languages} = useConfig();
  const showToast = useToast();
  const common = useLoad(() => api.commonGlossaries());
  useErrorToast(common.error, common.reload);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);

  const add = async (id: string) => {
    setBusyId(id);
    try {
      const r = await api.addCommonGlossary(id);
      setAdded((a) => [...a, id]);
      onAdded(r.item);
    } catch (e) {
      showToast({body: errMsg(e), type: 'error'});
    } finally {
      setBusyId(null);
    }
  };

  return (
    <VStack gap={2}>
      <Heading level={5}>常用术语库</Heading>
      {common.loading && !common.data ? <Spinner label="加载中" /> : null}
      <List>
        {common.data?.items.map((c) => {
          const isAdded = added.includes(c.id) || existing.includes(c.nameZh) || existing.includes(c.name);
          return (
            <ListItem
              key={c.id}
              label={c.nameZh || c.name}
              description={`${langName(languages, c.from)} → ${langName(languages, c.to)} · ${c.entryCount} 条`}
              endContent={
                <IconButton
                  label={isAdded ? '已添加' : '添加到我的术语库'}
                  tooltip={isAdded ? '已添加' : '添加到我的术语库'}
                  variant="ghost"
                  size="sm"
                  icon={<Glyph name="plus" />}
                  isDisabled={isAdded}
                  isLoading={busyId === c.id}
                  onClick={() => add(c.id)}
                />
              }
            />
          );
        })}
      </List>
    </VStack>
  );
}
