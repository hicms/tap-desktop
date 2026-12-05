import {VStack} from '@astryxdesign/core/VStack';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Text} from '@astryxdesign/core/Text';

export function AboutDialog({isOpen, onOpenChange}: {isOpen: boolean; onOpenChange: (open: boolean) => void}) {
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} purpose="info" width={440}>
      <DialogHeader title="关于云译" onOpenChange={onOpenChange} />
      <VStack gap={3} padding={4}>
        <Text>云译是一个自部署的个人翻译工具,支持文字、文档、PDF 与网页链接、图片、图文和字幕翻译。</Text>
        <Text color="secondary">译文由兼容 OpenAI 接口的翻译模型生成,数据保存在本机的 SQLite 数据库中。</Text>
      </VStack>
    </Dialog>
  );
}
