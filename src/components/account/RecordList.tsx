import {useState, type ReactNode} from 'react';
import {Glyph} from '../../components/layout/Illustration';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Pagination} from '@astryxdesign/core/Pagination';
import {DropdownMenu, type DropdownMenuOption} from '@astryxdesign/core/DropdownMenu';
import {Table, pixel, proportional, type TableColumn} from '@astryxdesign/core/Table';
import {useToast} from '@astryxdesign/core/Toast';
import {LangPair, TimeCell} from '../RecordCells';
import {excerpt} from '../../lib/format';
import {useErrorToast, asRows, copyText, useLoad} from './common';

const PAGE_SIZE = 10;

type Page<T> = {items: T[]; total: number};
type Row<T> = T & Record<string, unknown>;
type RecordFields = {id: string; src: string; dst: string; from: string; to: string; createdAt: number};

/** Server-paged list whose page number falls back to 1 whenever `filterKey` changes. */
export function usePagedList<T>(fetchPage: (page: number, pageSize: number) => Promise<Page<T>>, filterKey: string) {
  const [pageState, setPageState] = useState({key: filterKey, page: 1});
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (p: number) => setPageState({key: filterKey, page: p});
  const list = useLoad(() => fetchPage(page, PAGE_SIZE), [filterKey, page]);
  useErrorToast(list.error, list.reload);
  const items = list.data?.items ?? [];
  const removeOne = () => (items.length === 1 && page > 1 ? setPage(page - 1) : list.reload());
  return {items, total: list.data?.total ?? 0, page, setPage, loading: list.loading, hasData: !!list.data, error: list.error, reload: list.reload, removeOne};
}

type PagedList<T> = ReturnType<typeof usePagedList<T>>;

export function RecordTable<T extends RecordFields>({list, columns, empty}: {list: PagedList<T>; columns: TableColumn<Row<T>>[]; empty: ReactNode}) {
  const isInitialLoad = list.loading && !list.hasData;
  const isFailed = !!list.error && !list.hasData;
  return (
    <VStack gap={4}>
      {isInitialLoad ? (
        <VStack align="center" padding={8}>
          <Spinner label="加载中" />
        </VStack>
      ) : isFailed ? null : (
        <Table idKey="id" data={asRows(list.items)} columns={columns} emptyState={empty} />
      )}
      {list.total > PAGE_SIZE ? (
        <HStack justify="center">
          <Pagination page={list.page} onChange={list.setPage} totalItems={list.total} pageSize={PAGE_SIZE} isDisabled={list.loading} />
        </HStack>
      ) : null}
    </VStack>
  );
}

export function RowActions({dst, openLabel, onOpen, items}: {dst: string; openLabel: string; onOpen: () => void; items: DropdownMenuOption[]}) {
  const showToast = useToast();
  const copy = async () => showToast((await copyText(dst)) ? {body: '已复制'} : {body: '复制失败', type: 'error'});
  return (
    <HStack gap={1} justify="end">
      <IconButton label={openLabel} tooltip={openLabel} variant="ghost" size="sm" icon={<Glyph name="external" />} onClick={onOpen} />
      <DropdownMenu
        hasChevron={false}
        renderTrigger={(props) => <IconButton {...props} label="更多操作" variant="ghost" size="sm" icon={<Glyph name="more" />} />}
        items={[{label: '复制译文', onClick: copy}, ...items]}
      />
    </HStack>
  );
}

/** Columns shared by the history and favorites tables; `typeColumn` is only meaningful for history. */
export function recordColumns<T extends RecordFields>(actions: (item: Row<T>) => ReactNode, typeColumn?: TableColumn<Row<T>>): TableColumn<Row<T>>[] {
  return [
    {
      key: 'summary',
      header: '内容摘要',
      width: proportional(3, {minWidth: 200}),
      renderCell: (r) => (
        <VStack gap={0.5}>
          <Text weight="medium" maxLines={1}>{excerpt(r.src, 160)}</Text>
          {r.dst ? <Text color="secondary" maxLines={1}>{excerpt(r.dst, 160)}</Text> : null}
        </VStack>
      ),
    },
    ...(typeColumn ? [typeColumn] : []),
    {key: 'languages', header: '语言', width: pixel(100), renderCell: (r) => <LangPair from={r.from} to={r.to} />},
    {key: 'createdAt', header: '时间', width: pixel(130), renderCell: (r) => <TimeCell ts={r.createdAt} />},
    {key: 'actions', header: '操作', width: pixel(96), align: 'end', renderCell: actions},
  ];
}
