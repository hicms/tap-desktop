import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {TextInput} from '@astryxdesign/core/TextInput';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {useToast} from '@astryxdesign/core/Toast';
import {api} from '../api';
import type {HistoryItem, HistoryType} from '../types';
import {AuthGate, PageHeader, errMsg, useDebounced} from '../components/account/common';
import {pixel} from '@astryxdesign/core/Table';
import {RecordTable, RowActions, recordColumns, usePagedList} from '../components/account/RecordList';

const TYPE_LABEL: Record<HistoryType, string> = {text: '文字', doc: '文档', web: '网页', image: '图片', graphic: '图文'};

function reopenPath(it: HistoryItem): string {
  if ((it.type === 'doc' || it.type === 'web') && it.refId) return `/read/${it.refId}`;
  if ((it.type === 'image' || it.type === 'graphic') && it.refId) return `/graphic/${it.refId}`;
  return '/?' + new URLSearchParams({text: it.src, from: it.from, to: it.to}).toString();
}

export default function History() {
  return (
    <AuthGate description="登录后查看翻译历史">
      <HistoryInner />
    </AuthGate>
  );
}

function HistoryInner() {
  const navigate = useNavigate();
  const showToast = useToast();
  const [type, setType] = useState('all');
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim());
  const list = usePagedList(
    (page, pageSize) => api.history({type: type === 'all' ? undefined : type, q: dq || undefined, page, pageSize}),
    type + '|' + dq,
  );
  const [delTarget, setDelTarget] = useState<HistoryItem | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [acting, setActing] = useState(false);
  const isFiltering = type !== 'all' || !!dq;

  const act = async (run: () => Promise<void>, done: string, close: () => void) => {
    setActing(true);
    try {
      await run();
      showToast({body: done});
    } catch (e) {
      showToast({body: errMsg(e), type: 'error'});
    } finally {
      setActing(false);
      close();
    }
  };

  const favorite = async (it: HistoryItem) => {
    try {
      await api.addFavorite({src: it.src, dst: it.dst, from: it.from, to: it.to});
      showToast({body: '已加入收藏'});
    } catch (e) {
      showToast({body: errMsg(e), type: 'error'});
    }
  };

  const columns = recordColumns<HistoryItem>(
    (it) => (
      <RowActions
        dst={it.dst}
        openLabel="重新打开"
        onOpen={() => navigate(reopenPath(it))}
        items={[...(it.type === 'text' ? [{label: '收藏', onClick: () => favorite(it)}] : []), {label: '删除', variant: 'destructive' as const, onClick: () => setDelTarget(it)}]}
      />
    ),
    {key: 'type', header: '类型', width: pixel(80), renderCell: (it) => <Text color="secondary">{TYPE_LABEL[it.type]}</Text>},
  );

  return (
    <VStack gap={5}>
      <PageHeader
        title="翻译历史"
        actions={<Button label="清空全部" variant="ghost" isDisabled={!list.total && !isFiltering} onClick={() => setClearOpen(true)} />}
      />
      <HStack justify="between" align="center" wrap="wrap" gap={3}>
        <SegmentedControl label="记录类型" value={type} onChange={setType} size="sm">
          <SegmentedControlItem value="all" label="全部" />
          {(Object.keys(TYPE_LABEL) as HistoryType[]).map((t) => (
            <SegmentedControlItem key={t} value={t} label={TYPE_LABEL[t]} />
          ))}
        </SegmentedControl>
        <TextInput label="搜索历史" isLabelHidden type="search" placeholder="搜索原文或译文" startIcon="search" hasClear value={q} onChange={setQ} width={280} />
      </HStack>
      <RecordTable
        list={list}
        columns={columns}
        empty={
          <EmptyState
            isCompact
            title={isFiltering ? '没有找到匹配的记录' : '还没有翻译记录'}
            actions={isFiltering ? undefined : <Button label="去翻译" variant="primary" onClick={() => navigate('/')} />}
          />
        }
      />
      <AlertDialog
        isOpen={!!delTarget}
        onOpenChange={(o) => !o && setDelTarget(null)}
        title="删除这条记录?"
        description="删除后无法恢复。"
        actionLabel="删除"
        cancelLabel="取消"
        isActionLoading={acting}
        onAction={() => delTarget && act(async () => { await api.deleteHistory(delTarget.id); list.removeOne(); }, '已删除', () => setDelTarget(null))}
      />
      <AlertDialog
        isOpen={clearOpen}
        onOpenChange={setClearOpen}
        title="清空全部历史?"
        description="所有翻译历史记录将被永久删除,无法恢复。"
        actionLabel="清空"
        cancelLabel="取消"
        isActionLoading={acting}
        onAction={() => act(async () => { await api.clearHistory(); list.setPage(1); list.reload(); }, '历史记录已清空', () => setClearOpen(false))}
      />
    </VStack>
  );
}
