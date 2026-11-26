import { invoke } from '@tauri-apps/api/core';
import { type ReactNode, useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { MemoSize } from '@/config/settings';

export type PaperSize = MemoSize | 'a4';

const PAGE: Record<PaperSize, string> = {
  '80mm': '@page { size: 80mm auto; margin: 3mm; }',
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
  useEffect(() => {
    if (!ready) return;
    // Give the browser a moment to lay out the print area before the dialog opens.
    const timer = window.setTimeout(() => {
      invoke('print_page')
        .catch((e: unknown) => console.error(e))
        .finally(onDone);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [ready, onDone]);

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
