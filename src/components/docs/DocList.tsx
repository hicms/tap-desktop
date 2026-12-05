import {useCallback, useEffect, useRef, useState} from 'react';
import {Glyph} from '../../components/layout/Illustration';
import {LangPair, StatusBadge, TimeCell} from '../RecordCells';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {Button} from '@astryxdesign/core/Button';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Heading} from '@astryxdesign/core/Heading';
import {HStack} from '@astryxdesign/core/HStack';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Link} from '@astryxdesign/core/Link';
import {Pagination} from '@astryxdesign/core/Pagination';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {Skeleton} from '@astryxdesign/core/Skeleton';
import {Table, pixel, proportional, type TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {VStack} from '@astryxdesign/core/VStack';
import {api} from '../../api';
import {useAuth} from '../../auth';
import {useConfig} from '../../config';
import {useNotify} from '../../lib/notice';
import type {DocRecord} from '../../types';
import {DownloadMenu} from './DownloadMenu';
import type {DocFetcher} from './docFetchers';
import {KIND_LABEL, docTitle, errMsg, isActive} from './labels';
import {RetranslateDialog} from './RetranslateDialog';

interface Props {
  /** Must be referentially stable (module level or memoized). */
  fetcher: DocFetcher;
  emptyText: string;
  pageSize?: number;
  /** Bump to force a reload, e.g. after creating a document. */
  refreshKey?: number;
  /** Overrides the default navigation to the reader page. */
  onOpen?: (doc: DocRecord) => void;
}

interface Row extends Record<string, unknown> {
  id: string;
  doc: DocRecord;
}

const POLL_MS = 2000;

export function DocList({fetcher, emptyText, pageSize = 10, refreshKey = 0, onOpen}: Props) {
  const {user, ready, openLogin} = useAuth();
  const {languages} = useConfig();
  const notify = useNotify();
  const userId = user?.id;
  const [items, setItems] = useState<DocRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [keyword, setKeyword] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [retrans, setRetrans] = useState<DocRecord | null>(null);
  const [toDelete, setToDelete] = useState<DocRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(keyword.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [keyword]);

  const load = useCallback(
    async (silent: boolean) => {
      if (!userId) return;
      const my = ++seq.current;
      if (!silent) setLoading(true);
      try {
        const r = await fetcher({q: query, page, pageSize});
        if (my !== seq.current) return;
        setItems(r.items);
        setTotal(r.total);
        if (r.items.length === 0 && page > 1 && r.total > 0) setPage(Math.ceil(r.total / pageSize));
      } catch (e) {
        if (my === seq.current && !silent) {
          notify.error(`加载失败:${errMsg(e)}`, {action: <Button label="重试" size="sm" onClick={() => void load(false)} />});
        }
      } finally {
        if (my === seq.current && !silent) setLoading(false);
      }
    },
    [fetcher, query, page, pageSize, userId, notify],
  );

  useEffect(() => {
    void load(false);
  }, [load, refreshKey]);

  useEffect(
    () => () => {
      seq.current++;
    },
    [],
  );

  const hasActive = items.some((d) => isActive(d.status));
  useEffect(() => {
    if (!hasActive) return;
    const t = setInterval(() => void load(true), POLL_MS);
    return () => clearInterval(t);
  }, [hasActive, load]);

  const retry = async (doc: DocRecord) => {
    try {
      await api.retranslateDoc(doc.id, {});
      await load(true);
    } catch (e) {
      notify.error(`操作失败:${errMsg(e)}`);
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api.deleteDoc(toDelete.id);
      setToDelete(null);
      await load(true);
    } catch (e) {
      notify.error(`操作失败:${errMsg(e)}`);
      setToDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  const columns: TableColumn<Row>[] = [
    {
      key: 'name',
      header: '文档',
      width: proportional(2, {minWidth: 140}),
      renderCell: ({doc}) => (
        <VStack gap={0.5}>
          {onOpen ? (
            <Link onClick={() => onOpen(doc)} maxLines={1}>
              {docTitle(doc)}
            </Link>
          ) : (
            <Link href={`/read/${doc.id}`} maxLines={1}>
              {docTitle(doc)}
            </Link>
          )}
          <Text type="supporting" size="xsm" maxLines={1}>
            {KIND_LABEL[doc.kind]}
            {doc.sourceUrl ? ' · ' + doc.sourceUrl : doc.sourceName && doc.sourceName !== doc.title ? ' · ' + doc.sourceName : ''}
          </Text>
        </VStack>
      ),
    },
    {
      key: 'lang',
      header: '语言',
      width: pixel(90),
      renderCell: ({doc}) => <LangPair from={doc.from} to={doc.to} />,
    },
    {
      key: 'status',
      header: '状态',
      width: proportional(1, {minWidth: 130}),
      renderCell: ({doc}) => (
        <VStack gap={1}>
          <HStack gap={2} align="center">
            <StatusBadge status={doc.status} />
            {doc.status === 'done' && <Text color="secondary">{doc.total} 段</Text>}
          </HStack>
          {isActive(doc.status) && (
            <ProgressBar
              label="翻译进度"
              isLabelHidden
              value={doc.done}
              max={Math.max(doc.total, 1)}
              isIndeterminate={doc.total === 0}
              hasValueLabel
              formatValueLabel={(v, m) => `${v}/${m}`}
            />
          )}
          {doc.status === 'failed' && (
            <Text color="secondary" maxLines={2}>
              {doc.error || '翻译失败'}
            </Text>
          )}
        </VStack>
      ),
    },
    {
      key: 'createdAt',
      header: '时间',
      width: pixel(130),
      renderCell: ({doc}) => <TimeCell ts={doc.createdAt} />,
    },
    {
      key: 'actions',
      header: '操作',
      width: pixel(130),
      align: 'end',
      renderCell: ({doc}) => (
        <HStack gap={0.5} justify="end" align="center">
          <IconButton
            label="打开阅读"
            tooltip="打开阅读"
            variant="ghost"
            size="sm"
            icon={<Glyph name="glossary" />}
            {...(onOpen ? {onClick: () => onOpen(doc)} : {href: `/read/${doc.id}`})}
          />
          <DownloadMenu doc={doc} isIconOnly />
          <DropdownMenu
            hasChevron={false}
            button={{label: '更多', tooltip: '更多', variant: 'ghost', size: 'sm', isIconOnly: true, icon: <Glyph name="more" />}}
            items={[
              ...(doc.status === 'failed' ? [{label: '重试', onClick: () => retry(doc)}] : []),
              {label: '重新翻译', onClick: () => setRetrans(doc), isDisabled: isActive(doc.status)},
              {label: '删除', variant: 'destructive' as const, onClick: () => setToDelete(doc)},
            ]}
          />
        </HStack>
      ),
    },
  ];

  const rows: Row[] = items.map((doc) => ({id: doc.id, doc}));

  let body;
  if (!ready) {
    body = <Skeleton height={120} />;
  } else if (!user) {
    body = <EmptyState isCompact title="登录后查看翻译记录" actions={<Button label="登录" onClick={openLogin} />} />;
  } else if (loading && items.length === 0) {
    body = (
      <VStack gap={2}>
        <Skeleton height={48} />
        <Skeleton height={48} />
        <Skeleton height={48} />
      </VStack>
    );
  } else {
    body = (
      <VStack gap={3}>
        <Table<Row>
          data={rows}
          columns={columns}
          idKey="id"
          verticalAlign="top"
          emptyState={<EmptyState isCompact title={query ? '没有找到匹配的记录' : emptyText} />}
        />
        {total > pageSize && (
          <HStack justify="center">
            <Pagination page={page} onChange={setPage} totalItems={total} pageSize={pageSize} label="记录分页" />
          </HStack>
        )}
      </VStack>
    );
  }

  return (
    <VStack gap={3}>
      <HStack justify="between" align="center" wrap="wrap" gap={3}>
        <Heading level={3}>最近翻译</Heading>
        {user && (total > pageSize || keyword) && (
          <TextInput
            label="搜索"
            isLabelHidden
            type="search"
            placeholder="搜索标题"
            startIcon="search"
            hasClear
            value={keyword}
            onChange={setKeyword}
            width={260}
          />
        )}
      </HStack>
      {body}
      <RetranslateDialog
        doc={retrans}
        onClose={() => setRetrans(null)}
        onDone={() => {
          setRetrans(null);
          void load(true);
        }}
      />
      <AlertDialog
        isOpen={!!toDelete}
        onOpenChange={(o) => !o && !deleting && setToDelete(null)}
        title="删除文档"
        description={`确定要删除「${toDelete ? docTitle(toDelete) : ''}」吗?译文与原文将一并删除,此操作无法撤销。`}
        actionLabel="删除"
        cancelLabel="取消"
        isActionLoading={deleting}
        onAction={confirmDelete}
      />
    </VStack>
  );
}
