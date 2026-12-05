import {useEffect, useState} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {Heading} from '@astryxdesign/core/Heading';
import {Button} from '@astryxdesign/core/Button';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {TextInput} from '@astryxdesign/core/TextInput';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {Table, pixel, proportional} from '@astryxdesign/core/Table';
import {Pagination} from '@astryxdesign/core/Pagination';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Spinner} from '@astryxdesign/core/Spinner';
import {useToast} from '@astryxdesign/core/Toast';
import {api} from '../../api';
import {langName, useConfig} from '../../config';
import type {Glossary, GlossaryEntry} from '../../types';
import {useErrorToast, asRows, errMsg, useDebounced, useLoad} from '../account/common';
import {ImportDialog, ShareDialog} from './GlossaryDialogs';

const PAGE_SIZE = 20;

type EntryDraft = {id: string; src: string; dst: string};

export function EntriesPanel({
  glossary,
  onCountChange,
  onEdit,
  onDelete,
}: {
  glossary: Glossary;
  onCountChange: (count: number) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const {languages} = useConfig();
  const showToast = useToast();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim());
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [dq]);
  const entries = useLoad(() => api.glossaryEntries(glossary.id, {q: dq, page, pageSize: PAGE_SIZE}), [glossary.id, dq, page]);
  useErrorToast(entries.error, entries.reload);
  const total = entries.data?.total ?? 0;

  const [newSrc, setNewSrc] = useState('');
  const [newDst, setNewDst] = useState('');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [delTarget, setDelTarget] = useState<GlossaryEntry | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const [dialog, setDialog] = useState<'import' | 'share' | null>(null);

  const afterCountChange = (count: number) => {
    onCountChange(count);
    entries.reload();
  };
  const fail = (e: unknown) => showToast({body: errMsg(e), type: 'error'});

  const add = async () => {
    if (!newSrc.trim() || !newDst.trim()) return showToast({body: '请同时填写原文和译文', type: 'error'});
    setAdding(true);
    try {
      await api.addGlossaryEntry(glossary.id, {src: newSrc.trim(), dst: newDst.trim()});
      setNewSrc('');
      setNewDst('');
      setPage(1);
      afterCountChange(glossary.entryCount + 1);
    } catch (e) {
      fail(e);
    } finally {
      setAdding(false);
    }
  };

  const saveEdit = async () => {
    if (!draft) return;
    if (!draft.src.trim() || !draft.dst.trim()) return showToast({body: '原文和译文不能为空', type: 'error'});
    try {
      await api.updateGlossaryEntry(glossary.id, draft.id, {src: draft.src.trim(), dst: draft.dst.trim()});
      setDraft(null);
      entries.reload();
    } catch (e) {
      fail(e);
    }
  };

  const deleteEntry = async () => {
    if (!delTarget) return;
    setDelBusy(true);
    try {
      await api.deleteGlossaryEntry(glossary.id, delTarget.id);
      if (entries.data && entries.data.items.length === 1 && page > 1) setPage(page - 1);
      afterCountChange(Math.max(0, glossary.entryCount - 1));
    } catch (e) {
      fail(e);
    } finally {
      setDelBusy(false);
      setDelTarget(null);
    }
  };

  const editing = (e: GlossaryEntry) => draft?.id === e.id;

  return (
    <VStack gap={4}>
      <HStack justify="between" align="start" gap={3}>
        <VStack gap={1}>
          <Heading level={3}>{glossary.name}</Heading>
          <Text color="secondary">
            {langName(languages, glossary.from)} → {langName(languages, glossary.to)} · 共 {glossary.entryCount} 条
            {glossary.description ? ` · ${glossary.description}` : ''}
          </Text>
        </VStack>
        <DropdownMenu
          button={{label: '更多', variant: 'ghost'}}
          alignment="end"
          items={[
            {label: '导入 CSV', onClick: () => setDialog('import')},
            {label: '导出 CSV', onClick: () => api.exportGlossary(glossary.id).catch(fail)},
            {label: '分享', onClick: () => setDialog('share')},
            {type: 'divider'},
            {label: '编辑术语库', onClick: onEdit},
            {label: '删除术语库', variant: 'destructive', onClick: onDelete},
          ]}
        />
      </HStack>

      <HStack justify="between" align="center" wrap="wrap" gap={3}>
        <HStack gap={2} align="center" wrap="wrap">
          <TextInput label="原文" isLabelHidden placeholder="原文" value={newSrc} onChange={setNewSrc} width={160} onEnter={add} />
          <TextInput label="译文" isLabelHidden placeholder="指定译文" value={newDst} onChange={setNewDst} width={160} onEnter={add} />
          <Button label="添加术语" isLoading={adding} onClick={add} />
        </HStack>
        <TextInput label="搜索术语" isLabelHidden placeholder="搜索术语" startIcon="search" hasClear value={q} onChange={setQ} width={200} />
      </HStack>

      <Table
        idKey="id"
        data={asRows(entries.data?.items ?? [])}
        emptyState={
          entries.loading ? <Spinner label="加载中" /> : <EmptyState isCompact title={dq ? '没有匹配的术语' : '还没有术语'} />
        }
        columns={[
          {
            key: 'src',
            header: '原文',
            width: proportional(2),
            renderCell: (e) =>
              editing(e) ? (
                <TextInput label="原文" isLabelHidden size="sm" value={draft!.src} onChange={(v) => setDraft({...draft!, src: v})} onEnter={saveEdit} />
              ) : (
                <Text>{e.src}</Text>
              ),
          },
          {
            key: 'dst',
            header: '译文',
            width: proportional(2),
            renderCell: (e) =>
              editing(e) ? (
                <TextInput label="译文" isLabelHidden size="sm" value={draft!.dst} onChange={(v) => setDraft({...draft!, dst: v})} onEnter={saveEdit} />
              ) : (
                <Text>{e.dst}</Text>
              ),
          },
          {
            key: 'actions',
            header: '操作',
            width: pixel(140),
            align: 'end',
            renderCell: (e) =>
              editing(e) ? (
                <HStack gap={1} justify="end">
                  <Button label="保存" size="sm" onClick={saveEdit} />
                  <Button label="取消" size="sm" variant="ghost" onClick={() => setDraft(null)} />
                </HStack>
              ) : (
                <HStack gap={1} justify="end">
                  <Button label="编辑" size="sm" variant="ghost" onClick={() => setDraft({id: e.id, src: e.src, dst: e.dst})} />
                  <Button label="删除" size="sm" variant="ghost" onClick={() => setDelTarget(e)} />
                </HStack>
              ),
          },
        ]}
      />
      {total > PAGE_SIZE ? (
        <HStack justify="center">
          <Pagination page={page} onChange={setPage} totalItems={total} pageSize={PAGE_SIZE} />
        </HStack>
      ) : null}

      <AlertDialog
        isOpen={!!delTarget}
        onOpenChange={(o) => !o && !delBusy && setDelTarget(null)}
        title="删除术语"
        description={`确定删除「${delTarget?.src ?? ''} → ${delTarget?.dst ?? ''}」吗?`}
        actionLabel="删除"
        cancelLabel="取消"
        isActionLoading={delBusy}
        onAction={deleteEntry}
      />
      {dialog === 'import' ? (
        <ImportDialog
          glossary={glossary}
          onClose={() => setDialog(null)}
          onImported={(n) => {
            setPage(1);
            afterCountChange(glossary.entryCount + n);
          }}
        />
      ) : null}
      {dialog === 'share' ? <ShareDialog glossary={glossary} onClose={() => setDialog(null)} /> : null}
    </VStack>
  );
}
