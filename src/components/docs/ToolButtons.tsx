import type {ReactNode} from 'react';
import {Glyph} from '../../components/layout/Illustration';
import {Button} from '@astryxdesign/core/Button';
import {VStack} from '@astryxdesign/core/VStack';

/** Tools-slot entries shared by the document-like pages: glossary shortcut and the switch into the records view. */
export function GlossaryButton() {
  return <Button label="术语库" variant="ghost" size="sm" icon={<Glyph name="glossary" />} href="/glossarys" />;
}

export function RecordsButton({label, onClick}: {label: string; onClick: () => void}) {
  return <Button label={label + ' ›'} variant="ghost" size="sm" onClick={onClick} />;
}

/** Secondary view inside the workspace card (records, results) with a way back to the entry block. */
export function SubView({onBack, backLabel = '返回上传', children}: {onBack: () => void; backLabel?: string; children: ReactNode}) {
  return (
    <VStack gap={4} padding={6}>
      <VStack align="start">
        <Button label={backLabel} variant="ghost" size="sm" icon={<Glyph name="arrow-left" />} onClick={onBack} />
      </VStack>
      {children}
    </VStack>
  );
}
