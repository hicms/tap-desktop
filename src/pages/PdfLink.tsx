import {useRef, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Center} from '@astryxdesign/core/Center';
import {HStack} from '@astryxdesign/core/HStack';
import {Button} from '@astryxdesign/core/Button';
import {Link} from '@astryxdesign/core/Link';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {StackItem} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {VStack} from '@astryxdesign/core/VStack';
import {api} from '../api';
import {useAuth} from '../auth';
import {useNotify} from '../lib/notice';
import {DocList} from '../components/docs/DocList';
import {DocOptions} from '../components/docs/DocOptions';
import {RecordsButton, SubView} from '../components/docs/ToolButtons';
import {kindsFetcher} from '../components/docs/docFetchers';
import {errMsg, validateHttpUrl} from '../components/docs/labels';
import {useDocOptions} from '../components/docs/useDocOptions';
import {Illustration} from '../components/layout/Illustration';
import {WorkspaceCard} from '../components/layout/WorkspaceCard';

type Mode = 'pdf' | 'web';

const fetchUrlDocs = kindsFetcher(['pdf', 'web']);

const EXAMPLES: Record<Mode, {label: string; url: string}[]> = {
  pdf: [
    {label: 'Attention Is All You Need', url: 'https://arxiv.org/pdf/1706.03762'},
    {label: 'BERT 论文', url: 'https://arxiv.org/pdf/1810.04805'},
  ],
  web: [
    {label: 'Wikipedia: Machine translation', url: 'https://en.wikipedia.org/wiki/Machine_translation'},
    {label: 'Wikipedia: Transformer', url: 'https://en.wikipedia.org/wiki/Transformer_(deep_learning_architecture)'},
  ],
};

export default function PdfLink() {
  const {requireLogin} = useAuth();
  const navigate = useNavigate();
  const options = useDocOptions();
  const [mode, setMode] = useState<Mode>('pdf');
  const [url, setUrl] = useState('');
  const notify = useNotify();
  const [showRecords, setShowRecords] = useState(false);

  const submitting = useRef(false);

  const submit = async () => {
    if (submitting.current) return;
    const bad = validateHttpUrl(url);
    if (bad) {
      void notify.error(bad);
      return;
    }
    if (!requireLogin()) return;
    const target = url.trim();
    const kind = mode === 'web' && /\.pdf$/i.test(new URL(target).pathname) ? 'pdf' : mode;
    submitting.current = true;
    try {
      const o = await options.resolve();
      const r = await api.createDocFromUrl({url: target, kind, ...o});
      navigate(`/read/${r.doc.id}`);
    } catch (e) {
      notify.error(`提交失败:${errMsg(e)}`);
    } finally {
      submitting.current = false;
    }
  };

  const isPdf = mode === 'pdf';

  if (showRecords) {
    return (
      <WorkspaceCard>
        <SubView onBack={() => setShowRecords(false)} backLabel="返回翻译">
          <DocList fetcher={fetchUrlDocs} emptyText="还没有翻译过链接" />
        </SubView>
      </WorkspaceCard>
    );
  }

  return (
    <WorkspaceCard tools={<RecordsButton label="链接翻译记录" onClick={() => setShowRecords(true)} />}>
      <VStack gap={0} height="100%">
        <StackItem size="fill">
          <Center height="100%" minHeight="calc(100vh - 324px)" padding={6}>
            <VStack align="center" gap={5} maxWidth={720} width="100%">
              <SegmentedControl
                label="翻译类型"
                size="sm"
                value={mode}
                onChange={(v) => setMode(v as Mode)}
              >
                <SegmentedControlItem value="pdf" label="PDF 链接" />
                <SegmentedControlItem value="web" label="网页翻译" />
              </SegmentedControl>
              <Illustration src="/illustrations/hero-pdf.png" width={160} height={160} />
              <HStack gap={3} align="start" width="100%">
                <StackItem size="fill">
                  <TextInput
                    label={isPdf ? 'PDF 链接' : '网页地址'}
                    isLabelHidden
                    type="url"
                    size="lg"
                    placeholder={isPdf ? '请输入 PDF 链接 / arXiv PDF 链接' : '请输入网页地址'}
                    value={url}
                    onChange={setUrl}
                    onEnter={() => void submit()}
                    hasClear
                    width="100%"
                  />
                </StackItem>
                <Button label="翻译" variant="primary" size="lg" clickAction={submit} />
              </HStack>
              <Text type="supporting" color="placeholder">
                {isPdf ? '无需下载,直接翻译在线 PDF 文件和 arXiv 论文 PDF 链接' : '无需安装插件,输入网页地址即可得到双语对照'}
              </Text>
              <DocOptions state={options} />
            </VStack>
          </Center>
        </StackItem>
        <HStack gap={2} align="center" justify="center" wrap="wrap" paddingBlock={4}>
          <Text type="supporting">查看示例:</Text>
          {EXAMPLES[mode].map((ex) => (
            <Link
              key={ex.url}
              onClick={() => setUrl(ex.url)}
            >
              {ex.label}
            </Link>
          ))}
        </HStack>
      </VStack>
    </WorkspaceCard>
  );
}
