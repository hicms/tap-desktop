import {useCallback, useEffect, useMemo, useState} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {Grid} from '@astryxdesign/core/Grid';
import {Button} from '@astryxdesign/core/Button';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Spinner} from '@astryxdesign/core/Spinner';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {api} from '../../api';
import type {GraphicProject} from '../../types';
import {useNotify} from '../../lib/notice';
import {errMsg} from '../../lib/image-utils';
import {ProjectTile} from './ProjectTile';
import {RenameDialog} from './RenameDialog';
import {isSingle, projectTitle, renameProject} from './project';

type Filter = 'all' | 'multi' | 'single';

/** Project grid with type filter and rename / delete; the caller guarantees a logged-in user. */
export function GraphicRecords() {
  const [items, setItems] = useState<GraphicProject[] | null>(null);
  const notify = useNotify();
  const [filter, setFilter] = useState<Filter>('multi');
  const [renaming, setRenaming] = useState<GraphicProject | null>(null);
  const [deleting, setDeleting] = useState<GraphicProject | null>(null);

  const load = useCallback(() => {
    api.graphics().then(
      (r) => setItems(r.items.slice().sort((a, b) => b.updatedAt - a.updatedAt)),
      (e) => {
        setItems([]);
        notify.error(errMsg(e), {action: <Button label="重试" size="sm" onClick={load} />});
      },
    );
  }, [notify]);

  useEffect(load, [load]);

  const shown = useMemo(() => (items ?? []).filter((g) => filter === 'all' || (filter === 'single') === isSingle(g)), [items, filter]);

  const remove = async (g: GraphicProject) => {
    try {
      await api.deleteGraphic(g.id);
      setItems((xs) => xs?.filter((x) => x.id !== g.id) ?? xs);
    } catch (e) {
      notify.error(errMsg(e));
    }
    setDeleting(null);
  };

  return (
    <VStack gap={3} padding={6}>
      {items === null ? (
        <VStack align="center" padding={6}>
          <Spinner label="加载项目" />
        </VStack>
      ) : (
        <>
          <SegmentedControl label="项目类型" size="sm" value={filter} onChange={(v) => setFilter(v as Filter)}>
            <SegmentedControlItem value="all" label="全部" />
            <SegmentedControlItem value="multi" label="多图项目" />
            <SegmentedControlItem value="single" label="单图" />
          </SegmentedControl>
          {shown.length === 0 ? (
            <EmptyState
              isCompact
              title={filter === 'single' ? '还没有单图翻译记录' : '还没有图文翻译项目'}
              actions={filter === 'single' ? <Button label="去图片翻译" variant="secondary" href="/image" /> : undefined}
            />
          ) : (
            <Grid columns={{minWidth: 260}} gap={3}>
              {shown.map((g) => (
                <ProjectTile
                  key={g.id}
                  project={g}
                  menu={[
                    {label: '重命名', onClick: () => setRenaming(g)},
                    {label: '删除', variant: 'destructive', onClick: () => setDeleting(g)},
                  ]}
                />
              ))}
            </Grid>
          )}
        </>
      )}

      {renaming ? (
        <RenameDialog
          initial={projectTitle(renaming)}
          onClose={() => setRenaming(null)}
          onSave={async (title) => {
            const g = await renameProject(renaming, title);
            setItems((xs) => xs?.map((x) => (x.id === g.id ? {...x, title: g.title, updatedAt: g.updatedAt} : x)) ?? xs);
          }}
        />
      ) : null}
      <AlertDialog
        isOpen={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="删除项目"
        description={`确定删除「${deleting ? projectTitle(deleting) : ''}」及其全部页面吗?此操作无法撤销。`}
        actionLabel="删除"
        cancelLabel="取消"
        onAction={() => deleting && void remove(deleting)}
      />
    </VStack>
  );
}
