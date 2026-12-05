import type {ReactNode} from 'react';
import {Center} from '@astryxdesign/core/Center';
import {ClickableCard} from '@astryxdesign/core/ClickableCard';
import {VStack} from '@astryxdesign/core/VStack';
import {HeroText} from './Hero';

interface Props {
  visual: ReactNode;
  title: ReactNode;
  hint: ReactNode;
  label: string;
  onOpen: () => void;
  onDropFiles: (files: File[]) => void;
  /** Controls under the hint; they sit outside the clickable card so they stay separate interactive elements. */
  children?: ReactNode;
}

/** Entry block: the artwork + title card opens the file picker, and files can be dropped anywhere on the block. */
export function UploadHero({visual, title, hint, label, onOpen, onDropFiles, children}: Props) {
  return (
    <VStack
      width="100%"
      height="100%"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onDropFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <Center height="100%" minHeight="calc(100vh - 200px)" padding={8}>
        <VStack align="center" gap={4} maxWidth={720} width="100%">
          <ClickableCard label={label} variant="transparent" padding={6} onClick={onOpen}>
            <HeroText visual={visual} title={title} hint={hint} />
          </ClickableCard>
          {children}
        </VStack>
      </Center>
    </VStack>
  );
}
