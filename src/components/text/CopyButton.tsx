import {useEffect, useRef, useState} from 'react';
import {Glyph} from '../../components/layout/Illustration';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {copyText} from '../../lib/format';

interface Props {
  text: string;
  /** Accessible name and tooltip. */
  label?: string;
  size?: 'sm' | 'md';
  isDisabled?: boolean;
  /** Shows this text next to the icon (and "已复制" after a copy) instead of an icon-only button. */
  caption?: string;
}

export function CopyButton({text, label = '复制', size = 'sm', isDisabled, caption}: Props) {
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    if (!(await copyText(text))) return;
    setDone(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setDone(false), 1600);
  };
  const icon = <Glyph name={done ? 'check' : 'copy'} />;
  if (caption) return <Button label={done ? '已复制' : caption} variant="ghost" size={size} isDisabled={isDisabled || !text} icon={icon} onClick={copy} />;
  return (
    <IconButton label={done ? '已复制' : label} tooltip={done ? '已复制' : label} variant="ghost" size={size} isDisabled={isDisabled || !text} icon={icon} onClick={copy} />
  );
}
