import { useCallback, useEffect, useRef, useState } from 'react';

export interface CellRangeConfig {
  /** Row numbers in table order */
  rowOrder: number[];
  /** Editable field for a table column (cell index in the row), or null when the column cannot be copied or pasted */
  fieldAt: (cellIndex: number) => string | null;
  /** Optional read-only field lookup for copying non-editable columns (defaults to fieldAt) */
  readFieldAt?: (cellIndex: number) => string | null;
  /** Current display text of one cell (what Ctrl+C copies) */
  readCell: (rowNumber: number, field: string) => string;
  /** Writes one cell from pasted text (the view parses numbers and text) */
  writeCell: (rowNumber: number, field: string, text: string) => void;
  /** Table element attribute value, used to highlight the selected cells */
  tableKey: string;
}

interface Pos {
  row: number;
  col: number;
}

export interface CellClipInfo {
  rows: number;
  cols: number;
  text: string;
}

/** Shared in-app clipboard fallback so cell copy/paste works even when iframe blocks navigator.clipboard */
let sharedGridClip: CellClipInfo | null = null;
const clipListeners = new Set<() => void>();

export function getSharedGridClip(): CellClipInfo | null {
  return sharedGridClip;
}

export function setSharedGridClip(text: string): CellClipInfo {
  const cleaned = text.replace(/\r/g, '');
  const lines = cleaned.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  const cols = lines.reduce((m, l) => Math.max(m, l.split('\t').length), 0);
  sharedGridClip = {
    rows: Math.max(1, lines.length),
    cols: Math.max(1, cols),
    text: cleaned,
  };
  clipListeners.forEach((fn) => fn());
  return sharedGridClip;
}

function parseClipboardMatrix(text: string): string[][] {
  const normalized = text.replace(/\r/g, '');
  const lines = normalized.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.map((line) => line.split('\t'));
}

export interface CellPasteWrite {
  rowNumber: number;
  field: string;
  text: string;
}

export function computeCellPasteWrites(params: {
  text: string;
  box: { r0: number; r1: number; c0: number; c1: number };
  rowOrder: number[];
  fieldAt: (cellIndex: number) => string | null;
}): CellPasteWrite[] {
  const { text, box, rowOrder, fieldAt } = params;
  if (!text) return [];
  const matrix = parseClipboardMatrix(text);
  if (matrix.length === 0) return [];
  const srcRows = matrix.length;
  const srcCols = matrix.reduce((m, row) => Math.max(m, row.length), 0);
  if (srcCols === 0) return [];

  const dstRows = box.r1 - box.r0 + 1;
  const dstCols = box.c1 - box.c0 + 1;
  const writes: CellPasteWrite[] = [];

  if (srcRows === 1 && srcCols === 1) {
    const val = (matrix[0][0] ?? '').trim();
    for (let r = box.r0; r <= box.r1; r++) {
      const rn = rowOrder[r];
      if (rn === undefined) continue;
      for (let col = box.c0; col <= box.c1; col++) {
        const field = fieldAt(col);
        if (!field) continue;
        writes.push({ rowNumber: rn, field, text: val });
      }
    }
    return writes;
  }

  const targetRowCount = dstRows > 1 ? dstRows : srcRows;
  const getTargetField = (colOffset: number): string | null => {
    if (dstCols > 1 && colOffset >= dstCols) return null;
    return fieldAt(box.c0 + colOffset);
  };

  for (let i = 0; i < targetRowCount; i++) {
    const rn = rowOrder[box.r0 + i];
    if (rn === undefined) continue;
    const srcRow = matrix[i % srcRows];
    for (let j = 0; j < srcRow.length; j++) {
      const field = getTargetField(j);
      if (!field) continue;
      writes.push({ rowNumber: rn, field, text: (srcRow[j] ?? '').trim() });
    }
  }
  return writes;
}

/**
 * Excel-style cell-range selection for editable tables:
 * - Click or drag across cells (or Shift+Click to extend selection) within a row, column, or block.
 * - Ctrl+C / Copy copies single cell, multi-cell row slice, or full block as tab-separated text.
 * - Ctrl+V / Paste supports:
 *   1) Single copied cell -> broadcasts into all selected cells/rows.
 *   2) Single copied row (multiple cells) -> repeats across all selected rows (even if only 1 column is selected).
 *   3) Multi-row block -> pastes 1:1 or tiles across selected rows.
 */
export function useCellRange(config: CellRangeConfig) {
  const [anchor, setAnchor] = useState<Pos | null>(null);
  const [focus, setFocus] = useState<Pos | null>(null);
  const [clipVersion, setClipVersion] = useState(0);
  const dragging = useRef(false);
  const configRef = useRef(config);
  configRef.current = config;
  const clipboardWriteFailed = useRef(false);

  useEffect(() => {
    const bump = () => setClipVersion((v) => v + 1);
    clipListeners.add(bump);
    return () => {
      clipListeners.delete(bump);
    };
  }, []);

  const bounds = (a: Pos | null, b: Pos | null) => {
    if (!a || !b) return null;
    return {
      r0: Math.min(a.row, b.row),
      r1: Math.max(a.row, b.row),
      c0: Math.min(a.col, b.col),
      c1: Math.max(a.col, b.col),
    };
  };
  const box = bounds(anchor, focus);
  const selRows = box ? box.r1 - box.r0 + 1 : 0;
  const selCols = box ? box.c1 - box.c0 + 1 : 0;
  const cellCount = selRows * selCols;

  const pos = (rowNumber: number, cellIndex: number): Pos => ({
    row: configRef.current.rowOrder.indexOf(rowNumber),
    col: cellIndex,
  });

  const isTrackableCol = (cellIndex: number): boolean => {
    const c = configRef.current;
    return Boolean(c.fieldAt(cellIndex) || c.readFieldAt?.(cellIndex));
  };

  const onCellDown = useCallback((rowNumber: number, cellIndex: number, e: React.MouseEvent) => {
    if (e.button !== 0 || !isTrackableCol(cellIndex)) return;
    const p = pos(rowNumber, cellIndex);
    if (p.row < 0) return;

    if (e.shiftKey && anchor) {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      setFocus(p);
      dragging.current = false;
      return;
    }

    dragging.current = true;
    setAnchor(p);
    setFocus(p);
  }, [anchor]);

  const onCellOver = useCallback((rowNumber: number, cellIndex: number) => {
    if (!dragging.current || !isTrackableCol(cellIndex)) return;
    const p = pos(rowNumber, cellIndex);
    if (p.row < 0) return;
    setFocus((prev) => {
      if (prev && prev.row === p.row && prev.col === p.col) return prev;
      // Moving across cells leaves single-input text selection and switches to range selection
      if (anchor && (p.row !== anchor.row || p.col !== anchor.col)) {
        window.getSelection()?.removeAllRanges();
        const active = document.activeElement as HTMLElement | null;
        if (active && active.closest?.(`table[data-range-table="${configRef.current.tableKey}"]`)) {
          if (/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) {
            active.blur();
          }
        }
      }
      return p;
    });
  }, [anchor]);

  useEffect(() => {
    const up = () => {
      dragging.current = false;
    };
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  }, []);

  /** Cells of the current range, as tab-separated text rows */
  const selectedText = (): string => {
    const c = configRef.current;
    if (!box) return '';
    const lines: string[] = [];
    for (let r = box.r0; r <= box.r1; r++) {
      const rn = c.rowOrder[r];
      const cells: string[] = [];
      for (let col = box.c0; col <= box.c1; col++) {
        const field = c.readFieldAt ? c.readFieldAt(col) ?? c.fieldAt(col) : c.fieldAt(col);
        cells.push(field && rn !== undefined ? c.readCell(rn, field) : '');
      }
      lines.push(cells.join('\t'));
    }
    return lines.join('\n');
  };

  const copy = useCallback(async () => {
    if (!box) return 0;
    const text = selectedText();
    setSharedGridClip(text);
    try {
      await navigator.clipboard.writeText(text);
      clipboardWriteFailed.current = false;
    } catch {
      clipboardWriteFailed.current = true;
    }
    return cellCount;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cellCount, box?.r0, box?.r1, box?.c0, box?.c1]);

  const readPasteText = async (): Promise<string> => {
    let text = sharedGridClip?.text || '';
    if (!clipboardWriteFailed.current) {
      try {
        const fromClipboard = await navigator.clipboard.readText();
        if (fromClipboard) {
          text = fromClipboard;
        }
      } catch {
        // Clipboard read blocked: use in-app copy
      }
    }
    return text;
  };

  const paste = useCallback(async () => {
    if (!box) return 0;
    const c = configRef.current;
    const text = await readPasteText();
    const writes = computeCellPasteWrites({
      text,
      box,
      rowOrder: c.rowOrder,
      fieldAt: c.fieldAt,
    });
    writes.forEach((w) => c.writeCell(w.rowNumber, w.field, w.text));
    return writes.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box?.r0, box?.r1, box?.c0, box?.c1]);

  /** Paste the currently copied cell(s) / row slice into arbitrary selected row numbers starting at the active column (or first editable column) */
  const pasteIntoRows = useCallback(
    async (targetRowNumbers: number[]) => {
      if (targetRowNumbers.length === 0) return 0;
      const c = configRef.current;
      const text = await readPasteText();
      if (!text) return 0;
      const matrix = parseClipboardMatrix(text);
      if (matrix.length === 0) return 0;

      // Determine starting column: active box.c0 if set, else first editable column
      let startCol = box?.c0 ?? -1;
      if (startCol < 0 || !c.fieldAt(startCol)) {
        for (let col = 0; col < 20; col++) {
          if (c.fieldAt(col)) {
            startCol = col;
            break;
          }
        }
      }
      if (startCol < 0) return 0;

      const sortedTargets = [...targetRowNumbers].sort((a, b) => a - b);
      let written = 0;
      sortedTargets.forEach((rn, i) => {
        const srcRow = matrix[i % matrix.length];
        srcRow.forEach((rawVal, j) => {
          const field = c.fieldAt(startCol + j);
          if (!field) return;
          c.writeCell(rn, field, rawVal.trim());
          written += 1;
        });
      });
      return written;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [box?.c0]
  );

  // Ctrl+C / Ctrl+V take over for ranges AND for single cells (when no text substring is selected inside an input)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || cellCount < 1) return;
      const target = e.target as HTMLElement | null;
      const tableEl = target?.closest?.('table[data-range-table]');
      const inThisTable = tableEl?.getAttribute('data-range-table') === configRef.current.tableKey;
      const isFormField = Boolean(target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

      // Never hijack Ctrl+C / Ctrl+V in inputs outside this table
      if (!inThisTable && isFormField) return;
      // If user is in a completely different table, let that table handle it
      if (tableEl && !inThisTable) return;

      const key = e.key.toLowerCase();
      if (key === 'c') {
        if (cellCount === 1 && target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
          const inp = target as HTMLInputElement;
          try {
            if (inp.selectionStart !== null && inp.selectionEnd !== null && inp.selectionStart !== inp.selectionEnd) {
              // User deliberately highlighted a substring inside one text cell — let native copy run
              return;
            }
          } catch {
            // number inputs may throw on selectionStart in some browsers
          }
        }
        e.preventDefault();
        void copy();
      } else if (key === 'v') {
        const clip = sharedGridClip;
        const hasMultiCellClip = Boolean(clip && (clip.rows > 1 || clip.cols > 1));
        if (cellCount >= 2 || hasMultiCellClip || target?.tagName === 'SELECT' || !isFormField) {
          e.preventDefault();
          void paste();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cellCount, copy, paste]);

  // Highlight selected cells cleanly
  useEffect(() => {
    const rows = document.querySelectorAll<HTMLTableRowElement>(
      `table[data-range-table="${config.tableKey}"] tbody tr`
    );
    const c = configRef.current;
    rows.forEach((tr, r) => {
      Array.from(tr.cells).forEach((td, col) => {
        const on =
          box !== null &&
          r >= box.r0 &&
          r <= box.r1 &&
          col >= box.c0 &&
          col <= box.c1 &&
          Boolean(c.fieldAt(col) || c.readFieldAt?.(col));
        td.classList.toggle('cell-range-on', on);
      });
    });
  });

  void clipVersion;

  return {
    cellCount,
    selRows,
    selCols,
    hasActiveCell: box !== null,
    activeAnchor: anchor,
    copiedClip: sharedGridClip,
    onCellDown,
    onCellOver,
    copy,
    paste,
    pasteIntoRows,
    clear: () => {
      setAnchor(null);
      setFocus(null);
    },
  };
}
