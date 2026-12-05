import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Button} from '@astryxdesign/core/Button';
import {TextInput} from '@astryxdesign/core/TextInput';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {useToast} from '@astryxdesign/core/Toast';
import {api} from '../api';
import type {Favorite} from '../types';
import {AuthGate, PageHeader, errMsg, useDebounced} from '../components/account/common';
import {RecordTable, RowActions, recordColumns, usePagedList} from '../components/account/RecordList';

export default function Favorites() {
  return (
    <AuthGate description="登录后查看我的收藏">
      <FavoritesInner />
    </AuthGate>
  );
}

function FavoritesInner() {
  const navigate = useNavigate();
  const showToast = useToast();
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim());
  const list = usePagedList((page, pageSize) => api.favorites({q: dq || undefined, page, pageSize}), dq);
  const [delTarget, setDelTarget] = useState<Favorite | null>(null);
  const [acting, setActing] = useState(false);

  const doDelete = async () => {
    if (!delTarget) return;
    setActing(true);
    try {
      await api.deleteFavorite(delTarget.id);
      showToast({body: '已取消收藏'});
      list.removeOne();
    } catch (e) {
      showToast({body: errMsg(e), type: 'error'});
    } finally {
      setActing(false);
      setDelTarget(null);
    }
  };

  const columns = recordColumns<Favorite>((f) => (
    <RowActions
      dst={f.dst}
      openLabel="在翻译器中打开"
      onOpen={() => navigate('/?' + new URLSearchParams({text: f.src, from: f.from, to: f.to}).toString())}
      items={[{label: '取消收藏', variant: 'destructive', onClick: () => setDelTarget(f)}]}
    />
  ));

  return (
    <VStack gap={5}>
      <PageHeader title="我的收藏" />
      <HStack>
        <TextInput label="搜索收藏" isLabelHidden type="search" placeholder="搜索原文或译文" startIcon="search" hasClear value={q} onChange={setQ} width={280} />
      </HStack>
      <RecordTable
        list={list}
        columns={columns}
        empty={
          <EmptyState
            isCompact
            title={dq ? '没有找到匹配的收藏' : '还没有收藏'}
            actions={dq ? undefined : <Button label="去翻译" variant="primary" onClick={() => navigate('/')} />}
          />
        }
      />
      <AlertDialog
        isOpen={!!delTarget}
        onOpenChange={(o) => !o && setDelTarget(null)}
        title="取消收藏?"
        description="这条收藏将被删除,无法恢复。"
        actionLabel="删除"
        cancelLabel="保留"
        isActionLoading={acting}
        onAction={doDelete}
      />
    </VStack>
  );
}
