import {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {VStack} from '@astryxdesign/core/VStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Center} from '@astryxdesign/core/Center';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {api} from '../api';
import {useAuth} from '../auth';
import {AuthGate} from '../components/account/common';
import {WorkspaceCard} from '../components/layout/WorkspaceCard';
import {Illustration, Glyph} from '../components/layout/Illustration';
import {FilePicker} from '../components/layout/FilePicker';
import {GraphicRecords} from '../components/image/GraphicRecords';
import {TranslateOptions, useImageOptions} from '../components/image/TranslateOptions';
import {UploadHero} from '../components/layout/UploadHero';
import {selectImages, uploadPages} from '../components/image/uploadPages';
import {useNotify} from '../lib/notice';
import {baseName, errMsg} from '../lib/image-utils';

export default function GraphicList() {
  const navigate = useNavigate();
  const {requireLogin} = useAuth();
  const notify = useNotify();
  const [opts, setOpts] = useImageOptions();
  const [records, setRecords] = useState(false);
  const [upload, setUpload] = useState<{done: number; total: number} | null>(null);

  const create = async (input: File[]) => {
    if (upload || !requireLogin()) return;
    const files = selectImages(input);
    if (!files.length) {
      notify.error('请选择图片文件(PNG / JPG / WebP / GIF)');
      return;
    }
    setUpload({done: 0, total: files.length});
    try {
      const {item} = await api.createGraphic({title: baseName(files[0].name), from: opts.from, to: opts.to});
      const problems = await uploadPages(item.id, files, {onProgress: (done, total) => setUpload({done, total})});
      if (!problems.length) {
        navigate(`/graphic/${item.id}`);
        return;
      }
      notify.error('部分图片上传失败 — ' + problems.join(';'));
    } catch (e) {
      notify.error(errMsg(e));
    }
    setUpload(null);
  };

  return (
    <WorkspaceCard
      tools={
        <Button
          label={records ? '返回上传' : '图文翻译记录'}
          variant="ghost"
          size="sm"
          icon={records ? <Glyph name="arrow-left" /> : undefined}
          endContent={records ? undefined : <Glyph name="chevron-right" />}
          onClick={() => setRecords(!records)}
        />
      }
    >
      {records ? (
        <AuthGate description="登录后可查看和管理图文翻译项目">
          <GraphicRecords />
        </AuthGate>
      ) : (
        <FilePicker label="上传图片" isMultiple isLoading={!!upload} onFiles={(files) => void create(files)}>
          {(open) => (
            <VStack height="100%">
              <StackItem size="fill">
                <UploadHero
                  visual={<Illustration src="/illustrations/hero-graphic.png" width={128} height={128} />}
                  title={
                    <>
                      上传多张图片,创建<Text type="inherit" color="accent">图文翻译</Text>项目
                    </>
                  }
                  hint="支持 PNG、JPG、WebP、GIF 图片格式,可同时上传多张(单张不超过 15MB),按文件名顺序排列页面"
                  label="上传图片"
                  onOpen={open}
                  onDropFiles={(files) => void create(files)}
                >
                  {upload ? (
                    <Center width={320}>
                      <ProgressBar label={`正在上传图片 ${upload.done + 1}/${upload.total}`} value={upload.done} max={upload.total} />
                    </Center>
                  ) : null}
                  <TranslateOptions value={opts} onChange={setOpts} isDisabled={!!upload} languagesOnly />
                </UploadHero>
              </StackItem>
            </VStack>
          )}
        </FilePicker>
      )}
    </WorkspaceCard>
  );
}
