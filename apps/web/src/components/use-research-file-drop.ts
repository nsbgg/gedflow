import { useRef, useState, type DragEvent } from 'react';

/** File drops share the same validation/read path as the native file chooser. */
export function useResearchFileDrop(disabled: boolean, onFile: (file: File) => void, onError: (message: string) => void) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const isFileDrag = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');
  const reset = () => { depth.current = 0; setDragging(false); };
  return {
    'data-file-drag': dragging && !disabled ? 'true' : undefined,
    onDragEnter(event: DragEvent<HTMLElement>) {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      if (!disabled) { depth.current++; setDragging(true); }
    },
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
    },
    onDragLeave(event: DragEvent<HTMLElement>) {
      if (!isFileDrag(event)) return;
      if (--depth.current <= 0) reset();
    },
    onDrop(event: DragEvent<HTMLElement>) {
      if (!isFileDrag(event)) return;
      event.preventDefault(); event.stopPropagation(); reset();
      if (disabled) return;
      if (event.dataTransfer.files.length !== 1) { onError('Bitte ziehe jeweils nur eine Datei hierher.'); return; }
      onFile(event.dataTransfer.files[0]!);
    },
  };
}
