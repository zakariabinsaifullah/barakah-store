import { useVirtualizer } from '@tanstack/react-virtual';
import { type ReactNode, useRef } from 'react';
import { cn } from '@/lib/cn';

export interface Column<T> {
  key: string;
  header: string;
  /** CSS grid track, e.g. "2fr" or "8rem". */
  width: string;
  align?: 'right';
  render: (row: T) => ReactNode;
}

interface Props<T> {
  rows: T[];
  columns: Column<T>[];
  getKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** Shown instead of rows when the list is empty. */
  empty: ReactNode;
}

/**
 * A list that only draws the rows on screen, so thousands of rows stay smooth on a slow PC.
 * Row heights are measured, never fixed, so Bangla text is not clipped.
 */
export function VirtualTable<T>({ rows, columns, getKey, onRowClick, empty }: Props<T>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const template = { gridTemplateColumns: columns.map((c) => c.width).join(' ') };
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 56,
    overscan: 10,
    getItemKey: (index) => getKey(rows[index] as T),
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-card">
      <div
        role="row"
        style={template}
        className="grid gap-x-6 border-b border-line bg-raised px-5 py-2.5 text-sm font-medium text-muted"
      >
        {columns.map((c) => (
          <div key={c.key} role="columnheader" className={cn(c.align === 'right' && 'text-right')}>
            {c.header}
          </div>
        ))}
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {rows.length === 0 ? (
          empty
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index] as T;
              return (
                <div
                  key={item.key}
                  ref={virtualizer.measureElement}
                  data-index={item.index}
                  role="row"
                  tabIndex={onRowClick ? 0 : undefined}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onKeyDown={
                    onRowClick
                      ? (e) => {
                          if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(row);
                        }
                      : undefined
                  }
                  style={{ ...template, transform: `translateY(${item.start}px)` }}
                  className={cn(
                    'absolute top-0 left-0 grid w-full items-center gap-x-6 border-b border-line px-5 py-2.5',
                    onRowClick && 'cursor-pointer hover:bg-raised',
                  )}
                >
                  {columns.map((c) => (
                    <div
                      key={c.key}
                      role="cell"
                      className={cn('min-w-0', c.align === 'right' && 'text-right')}
                    >
                      {c.render(row)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
