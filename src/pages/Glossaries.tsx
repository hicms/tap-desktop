import {useEffect, useState} from 'react';
import {Glyph} from '../components/layout/Illustration';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Heading} from '@astryxdesign/core/Heading';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Divider} from '@astryxdesign/core/Divider';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Layout, LayoutContent, LayoutPanel} from '@astryxdesign/core/Layout';
import {List, ListItem} from '@astryxdesign/core/List';
import {Badge} from '@astryxdesign/core/Badge';
import {Spinner} from '@astryxdesign/core/Spinner';
import {api} from '../api';
import {useNotify} from '../lib/notice';
import {langName, useConfig} from '../config';
import type {Glossary} from '../types';
import {AuthGate, useErrorToast, PageHeader, useLoad} from '../components/account/common';
import {EntriesPanel} from '../components/glossary/EntriesPanel';
import {CommonGlossaries} from '../components/glossary/CommonGlossaries';
import {GlossaryDeleteConfirm, GlossaryFormDialog, RedeemDialog} from '../components/glossary/GlossaryDialogs';

export default function Glossaries() {
  return (
    <AuthGate description="登录后可以创建术语库">
      <GlossariesInner />
    </AuthGate>
  );
}

function GlossariesInner() {
  const {languages} = useConfig();
  const list = useLoad(() => api.glossaries());
  useErrorToast(list.error, list.reload);
  const items = list.data?.items ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formFor, setFormFor] = useState<Glossary | 'new' | null>(null);
  const [delFor, setDelFor] = useState<Glossary | null>(null);
  const [redeemOpen, setRedeemOpen] = useState(false);
  const notify = useNotify();

  const selected = items.find((g) => g.id === selectedId) ?? null;
  useEffect(() => {
    if (!list.data) return;
    if (!items.some((g) => g.id === selectedId)) setSelectedId(items[0]?.id ?? null);
  }, [list.data, items, selectedId]);

  const upsert = (g: Glossary) => {
    list.setData({items: items.some((x) => x.id === g.id) ? items.map((x) => (x.id === g.id ? g : x)) : [g, ...items]});
    setSelectedId(g.id);
  };

  const mine = (
    <VStack gap={2}>
      <HStack justify="between" align="center">
        <Heading level={5}>我的术语库</Heading>
        <IconButton label="导入分享码" tooltip="导入分享码" variant="ghost" size="sm" icon={<Glyph name="key" />} onClick={() => setRedeemOpen(true)} />
      </HStack>
      {list.loading && !list.data ? (
        <Spinner label="加载中" />
      ) : items.length === 0 ? (
        <EmptyState isCompact title="还没有术语库" />
      ) : (
        <List>
          {items.map((g) => (
            <ListItem
              key={g.id}
              label={g.name}
              description={`${langName(languages, g.from)} → ${langName(languages, g.to)}`}
              endContent={<Badge label={String(g.entryCount)} />}
              isSelected={g.id === selectedId}
              onClick={() => setSelectedId(g.id)}
            />
          ))}
        </List>
      )}
    </VStack>
  );

  return (
    <VStack gap={5}>
      <PageHeader title="术语库" actions={<Button label="新建术语库" variant="primary" onClick={() => setFormFor('new')} />} />

      <Layout
        height="auto"
        padding={0}
        start={
          <LayoutPanel width={280} padding={4} hasDivider isScrollable={false} label="术语库列表">
            <VStack gap={4}>
              {mine}
              <Divider />
              <CommonGlossaries
                existing={items.map((g) => g.name)}
                onAdded={(g) => {
                  upsert(g);
                  notify.info(`已添加术语库「${g.name}」`);
                }}
              />
            </VStack>
          </LayoutPanel>
        }
        content={
          <LayoutContent padding={4} isScrollable={false}>
            {selected ? (
              <EntriesPanel
                key={selected.id}
                glossary={selected}
                onCountChange={(count) => upsert({...selected, entryCount: count})}
                onEdit={() => setFormFor(selected)}
                onDelete={() => setDelFor(selected)}
              />
            ) : !list.loading ? (
              <EmptyState title="选择或新建一个术语库" />
            ) : null}
          </LayoutContent>
        }
      />

      {formFor ? (
        <GlossaryFormDialog
          initial={formFor === 'new' ? null : formFor}
          onClose={() => setFormFor(null)}
          onSaved={(g) => {
            upsert(g);
            setFormFor(null);
          }}
        />
      ) : null}
      {redeemOpen ? (
        <RedeemDialog
          onClose={() => setRedeemOpen(false)}
          onDone={(g) => {
            upsert(g);
            setRedeemOpen(false);
            notify.info(`已导入术语库「${g.name}」`);
          }}
        />
      ) : null}
      <GlossaryDeleteConfirm
        glossary={delFor}
        onClose={() => setDelFor(null)}
        onDeleted={(id) => {
          list.setData({items: items.filter((g) => g.id !== id)});
          setSelectedId(null);
          setDelFor(null);
          notify.info('术语库已删除');
        }}
      />
    </VStack>
  );
}
