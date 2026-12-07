import React, { useState } from 'react';
import { Copy, ClipboardPaste, ArrowDownToLine } from 'lucide-react';
import { JobItemRow } from '../types/procurement';

export type RowFields = Partial<JobItemRow>;

interface RowClipboard {
  page: string;
  rows: { rowNumber: number; fields: RowFields }[];
}

/** Last copied row(s). Kept per page so Quotation rows paste cleanly on Quotation, etc. */
let rowClip: RowClipboard | null = null;

interface RowCopyControlsProps {
  /** Page key, e.g. 'PRICE_CALC', 'INTERNAL_QUOTE', 'DOC-QT', 'SRFQ'. */
  page: string;
  /** Selected row numbers, in table order */
  selectedRows: number[];
  disabled?: boolean;
  /** Fields of one row to copy (returns null when the row is not found) */
  readRow: (rowNumber: number) => RowFields | null;
  /** Applies the copied fields to each target row */
  onPaste: (rows: { rowNumber: number; fields: RowFields }[]) => void;
}

/**
 * Flexible row copy/paste for selected rows:
 * - Select 1 row -> Copy row -> select any number of rows -> Paste into selected (fills all selected rows).
 * - Select multiple rows -> Copy rows -> select target rows -> Paste (tiles/repeats in order).
 * - Select multiple rows -> Fill down 1st -> all copies the top selected row into all other selected rows in one click.
 */
export const RowCopyControls: React.FC<RowCopyControlsProps> = ({
  page,
  selectedRows,
  disabled,
  readRow,
  onPaste,
}) => {
  const [note, setNote] = useState('');
  const [, setVersion] = useState(0);
  const clipForPage = rowClip && rowClip.page === page ? rowClip : null;
  const sortedSelected = [...selectedRows].sort((a, b) => a - b);

  const copy = () => {
    if (sortedSelected.length === 0) {
      setNote('Select one or more rows first.');
      return;
    }
    const copiedRows: { rowNumber: number; fields: RowFields }[] = [];
    for (const rn of sortedSelected) {
      const fields = readRow(rn);
      if (fields) copiedRows.push({ rowNumber: rn, fields });
    }
    if (copiedRows.length === 0) {
      setNote('Selected rows could not be read.');
      return;
    }
    rowClip = { page, rows: copiedRows };
    setVersion((v) => v + 1);
    const label =
      copiedRows.length === 1
        ? `Copied row ${copiedRows[0].rowNumber - 16}. Select target rows and paste.`
        : `Copied ${copiedRows.length} rows. Select target rows and paste.`;
    setNote(label);
  };

  const paste = () => {
    if (!clipForPage || clipForPage.rows.length === 0) {
      setNote('Copy one or more rows first.');
      return;
    }
    const sourceSet = new Set(clipForPage.rows.map((r) => r.rowNumber));
    const filteredTargets = sortedSelected.filter((rn) => !sourceSet.has(rn));
    const targets = filteredTargets.length > 0 ? filteredTargets : sortedSelected;
    if (targets.length === 0) {
      setNote('Select target rows to paste into.');
      return;
    }
    const updates = targets.map((rowNumber, i) => ({
      rowNumber,
      fields: JSON.parse(
        JSON.stringify(clipForPage.rows[i % clipForPage.rows.length].fields)
      ) as RowFields,
    }));
    onPaste(updates);
    setNote(
      `Pasted into ${targets.length} row${targets.length === 1 ? '' : 's'}.`
    );
  };

  const fillDownFromFirst = () => {
    if (sortedSelected.length < 2) return;
    const sourceRow = sortedSelected[0];
    const fields = readRow(sourceRow);
    if (!fields) return;
    const targets = sortedSelected.slice(1);
    onPaste(
      targets.map((rowNumber) => ({
        rowNumber,
        fields: JSON.parse(JSON.stringify(fields)) as RowFields,
      }))
    );
    rowClip = { page, rows: [{ rowNumber: sourceRow, fields }] };
    setVersion((v) => v + 1);
    setNote(
      `Copied Row ${sourceRow - 16} into ${targets.length} selected row${targets.length === 1 ? '' : 's'}.`
    );
  };

  return (
    <span className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={copy}
        disabled={disabled || sortedSelected.length === 0}
        className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
      >
        <Copy className="w-3.5 h-3.5" />
        <span>
          {sortedSelected.length > 1
            ? `Copy ${sortedSelected.length} rows`
            : 'Copy row'}
        </span>
      </button>
      <button
        type="button"
        onClick={paste}
        disabled={disabled || !clipForPage || sortedSelected.length === 0}
        title={
          clipForPage
            ? `${clipForPage.rows.length} row${clipForPage.rows.length === 1 ? '' : 's'} ready to paste`
            : 'Copy a row first'
        }
        className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
      >
        <ClipboardPaste className="w-3.5 h-3.5" />
        <span>
          Paste row{clipForPage && clipForPage.rows.length > 1 ? 's' : ''} into selected
        </span>
      </button>
      {sortedSelected.length >= 2 && (
        <button
          type="button"
          onClick={fillDownFromFirst}
          disabled={disabled}
          title={`Copy top selected row (#${sortedSelected[0] - 16}) into all ${sortedSelected.length - 1} other selected rows`}
          className="inline-flex items-center gap-1.5 rounded border border-blue-200 bg-blue-50 px-2.5 py-1.5 font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
        >
          <ArrowDownToLine className="w-3.5 h-3.5" />
          <span>Fill down #{sortedSelected[0] - 16} → all {sortedSelected.length}</span>
        </button>
      )}
      {note && <span className="text-slate-600">{note}</span>}
    </span>
  );
};

/** Pick only the listed fields from a row, so a paste never touches other columns. */
export function pickFields(item: JobItemRow | undefined, keys: (keyof JobItemRow)[]): RowFields | null {
  if (!item) return null;
  const out: RowFields = {};
  keys.forEach((k) => {
    (out as Record<string, unknown>)[k] = JSON.parse(JSON.stringify(item[k] ?? null));
  });
  return out;
}

interface CellRangeBarProps {
  cellCount: number;
  selRows: number;
  selCols: number;
  copiedClip: { rows: number; cols: number; text: string } | null;
  selectedRowCount?: number;
  disabled?: boolean;
  onCopy: () => Promise<number> | number;
  onPaste: () => Promise<number> | number;
  onPasteIntoSelectedRows?: () => Promise<number> | number;
  onClear: () => void;
}

export const CellRangeBar: React.FC<CellRangeBarProps> = ({
  cellCount,
  selRows,
  selCols,
  copiedClip,
  selectedRowCount = 0,
  disabled,
  onCopy,
  onPaste,
  onPasteIntoSelectedRows,
  onClear,
}) => {
  const [status, setStatus] = useState('');
  if (disabled) return null;

  const selLabel =
    cellCount === 0
      ? 'Click, drag, or Shift+Click cells to select a cell, row slice, or column range'
      : cellCount === 1
      ? '1 cell active (drag or Shift+Click to extend)'
      : `${cellCount} cells selected (${selRows} row${selRows === 1 ? '' : 's'} × ${selCols} col${selCols === 1 ? '' : 's'})`;

  return (
    <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-1.5 text-[11px] text-slate-600">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cellCount >= 2 ? 'font-semibold text-blue-800' : 'text-slate-500'}>
          {selLabel}
        </span>
        {cellCount >= 1 && (
          <button
            type="button"
            onClick={async () => {
              const n = await onCopy();
              setStatus(n > 0 ? `Copied ${n} cell${n === 1 ? '' : 's'}` : '');
            }}
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
          >
            <Copy className="w-3 h-3" />
            <span>Copy cell{cellCount > 1 ? 's' : ''} (Ctrl+C)</span>
          </button>
        )}
        {copiedClip && cellCount >= 1 && (
          <button
            type="button"
            onClick={async () => {
              const n = await onPaste();
              setStatus(n > 0 ? `Pasted ${n} cell${n === 1 ? '' : 's'}` : 'Nothing pasted');
            }}
            className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-medium text-blue-800 hover:bg-blue-100 cursor-pointer"
          >
            <ClipboardPaste className="w-3 h-3" />
            <span>
              Paste ({copiedClip.rows}×{copiedClip.cols})
            </span>
          </button>
        )}
        {copiedClip && selectedRowCount > 0 && onPasteIntoSelectedRows && (
          <button
            type="button"
            onClick={async () => {
              const n = await onPasteIntoSelectedRows();
              setStatus(n > 0 ? `Pasted into ${selectedRowCount} row${selectedRowCount === 1 ? '' : 's'}` : '');
            }}
            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
          >
            <ClipboardPaste className="w-3 h-3" />
            <span>Paste copied cells → {selectedRowCount} rows</span>
          </button>
        )}
        {status && <span className="font-medium text-slate-700">{status}</span>}
      </div>
      <div className="flex items-center gap-2">
        {copiedClip && (
          <span className="font-mono-tabular text-slate-400 truncate max-w-[200px]">
            Clip: {copiedClip.rows}×{copiedClip.cols}
          </span>
        )}
        {cellCount >= 1 && (
          <button
            type="button"
            onClick={() => {
              setStatus('');
              onClear();
            }}
            className="text-slate-500 hover:text-slate-800 underline cursor-pointer"
          >
            Clear cell sel
          </button>
        )}
      </div>
    </div>
  );
};
