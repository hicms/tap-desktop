import {useRef, type ReactNode} from 'react';
import {FileInput} from '@astryxdesign/core/FileInput';
import {VisuallyHidden} from '@astryxdesign/core/VisuallyHidden';
import {IMAGE_ACCEPT} from '../../lib/image-utils';

interface Props {
  label: string;
  /** Comma-separated accept list; defaults to images. */
  accept?: string;
  isMultiple?: boolean;
  isLoading?: boolean;
  onFiles: (files: File[]) => void;
  /** Receives the function that opens the system file picker. */
  children: (open: () => void) => ReactNode;
}

/** Keeps Astryx's FileInput as the one file-selection control while letting any element (hero, button) act as its trigger. */
export function FilePicker({label, accept = IMAGE_ACCEPT, isMultiple, isLoading, onFiles, children}: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const pick = (f: File | File[] | null) => {
    const files = Array.isArray(f) ? f : f ? [f] : [];
    // Controlled value never clears the native input, so picking the same file again would not fire change.
    if (ref.current) ref.current.value = '';
    if (files.length) onFiles(files);
  };
  return (
    <>
      {children(() => ref.current?.click())}
      <VisuallyHidden>
        {isMultiple ? (
          <FileInput ref={ref} label={label} isLabelHidden mode="dropzone" accept={accept} isMultiple value={[]} isLoading={isLoading} onChange={pick} />
        ) : (
          <FileInput ref={ref} label={label} isLabelHidden mode="dropzone" accept={accept} value={null} isLoading={isLoading} onChange={pick} />
        )}
      </VisuallyHidden>
    </>
  );
}
