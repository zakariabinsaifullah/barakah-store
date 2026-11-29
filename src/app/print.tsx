import { invoke } from '@tauri-apps/api/core';
import { type ReactNode, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { MemoSize } from '@/config/settings';

export type PaperSize = MemoSize | 'a4';

const PAGE: Record<PaperSize, string> = {
  // The paper width comes from the printer driver's roll setting; only the margin is set here.
  '80mm': '@page { margin: 3mm; }',
  a5: '@page { size: A5; margin: 10mm; }',
  a4: '@page { size: A4; margin: 12mm; }',
};

/**
 * Renders `children` into the print-only area and opens the system print dialog once.
 * On screen the area is hidden; on paper it is the only thing shown (see globals.css).
 */
export function PrintJob({
  size,
  ready,
  onDone,
  children,
}: {
  size: PaperSize;
  /** Set to true when the content has finished loading. */
  ready: boolean;
  onDone: () => void;
  children: ReactNode;
}) {
  // Callers pass a new function on every render; keeping it in a ref means a re-render of the
  // page cannot restart the timer and open the print dialog a second time.
  const done = useRef(onDone);
  done.current = onDone;
  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current) return;
    // Give the browser a moment to lay out the print area before the dialog opens.
    const timer = window.setTimeout(() => {
      started.current = true;
      invoke('print_page')
        .catch((e: unknown) => console.error(e))
        .finally(() => done.current());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [ready]);

  const root = document.getElementById('print-root');
  if (!root) return null;
  return createPortal(
    <div className={size === '80mm' ? 'print-80' : 'print-a5'}>
      <style>{PAGE[size]}</style>
      {children}
    </div>,
    root,
  );
}
