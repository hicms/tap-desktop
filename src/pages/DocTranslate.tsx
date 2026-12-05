import {useEffect, useRef, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Button} from '@astryxdesign/core/Button';
import {HStack} from '@astryxdesign/core/HStack';
import {useNotify} from '../lib/notice';
import {DocList} from '../components/docs/DocList';
import {DocUpload} from '../components/docs/DocUpload';
import {GlossaryButton, RecordsButton, SubView} from '../components/docs/ToolButtons';
import {kindFetcher} from '../components/docs/docFetchers';
import {DOC_EXTS, MAX_DOC_BYTES, extOf, isSubtitleExt} from '../components/docs/labels';
import {Illustration} from '../components/layout/Illustration';
import {WorkspaceCard} from '../components/layout/WorkspaceCard';

const fetchDocs = kindFetcher('doc');
const TYPE_ICONS = ['doc-pdf', 'doc-word', 'doc-ppt', 'doc-xls'];

export default function DocTranslate() {
  const navigate = useNavigate();
  const notify = useNotify();
  const [refreshKey, setRefreshKey] = useState(0);
  const [showRecords, setShowRecords] = useState(false);
  const subtitleToast = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => subtitleToast.current?.(), []);

  return (
    <WorkspaceCard
      tools={
        showRecords ? null : (
          <>
            <GlossaryButton />
            <RecordsButton label="文档翻译记录" onClick={() => setShowRecords(true)} />
          </>
        )
      }
    >
      {showRecords ? (
        <SubView onBack={() => setShowRecords(false)}>
          <DocList fetcher={fetchDocs} emptyText="还没有翻译过文档" refreshKey={refreshKey} />
        </SubView>
      ) : (
        <DocUpload
          label="上传文档"
          visual={
            <HStack gap={4}>
              {TYPE_ICONS.map((n) => (
                <Illustration key={n} src={`/illustrations/${n}.png`} width={64} height={64} />
              ))}
            </HStack>
          }
          title="点击或拖拽上传,即享文档翻译"
          hint="TXT、Markdown、HTML、DOCX、PDF、SRT、VTT,单个文件不超过 20MB"
          exts={DOC_EXTS}
          maxBytes={MAX_DOC_BYTES}
          onPick={(file) => {
            subtitleToast.current?.();
            subtitleToast.current = undefined;
            if (isSubtitleExt(extOf(file.name))) {
              subtitleToast.current = notify.info('检测到字幕文件', {action: <Button label="前往字幕翻译" size="sm" onClick={() => navigate('/video')} />});
            }
          }}
          onCreated={() => {
            setRefreshKey((k) => k + 1);
            setShowRecords(true);
          }}
        />
      )}
    </WorkspaceCard>
  );
}
