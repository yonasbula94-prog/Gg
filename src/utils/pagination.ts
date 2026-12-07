import type { DocPrefix } from '../types/procurement';

export interface PaginatedSlice<T> {
  pageNumber: number;
  totalPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  startIndex: number;
  items: T[];
}

export interface PaginatableRow {
  requestedDescription?: string;
  offeredDescription?: string;
}

/**
 * Estimates vertical line weight of an item row on A4 portrait so wrapped multi-line
 * descriptions never overflow past the bottom margin or clip into page footer blocks.
 */
export function estimateRowLineWeight(row: PaginatableRow): number {
  const req = (row.requestedDescription || '').trim();
  const off = (row.offeredDescription || '').trim();
  const maxLen = Math.max(req.length, off.length);
  if (maxLen <= 44) return 1;
  const wrappedLines = Math.ceil(maxLen / 44);
  return 1 + (wrappedLines - 1) * 0.45;
}

/**
 * Splits active trade-document rows automatically across A4 pages:
 * - Page 1 renders Customer / Recipient details (`TO:` block), Banner, Title & Table Header Row.
 * - Continuation Pages (Page 2+) skip the `TO:` Customer Detail section and repeat Banner, Title,
 *   Page X of Y indicator, and Table Header Row at the top.
 * - Final Page guarantees room at the bottom for Totals / Grand Total, relocated Commercial /
 *   Shipment Details, Terms of Sale, Bank Details (PI/CI), and Signatures.
 */
export function paginateTradeRows<T extends PaginatableRow>(
  rows: T[],
  prefix: DocPrefix | 'SUPPLIER_RFQ',
  options?: { hasBankDetails?: boolean; hasRemarks?: boolean }
): PaginatedSlice<T>[] {
  if (rows.length === 0) {
    return [
      {
        pageNumber: 1,
        totalPages: 1,
        isFirstPage: true,
        isLastPage: true,
        startIndex: 0,
        items: [],
      },
    ];
  }

  // Page vertical capacities in weighted row units
  const PAGE1_CAPACITY = prefix === 'SUPPLIER_RFQ' ? 16 : 16;
  const CONT_CAPACITY = 23; // Continuation pages skip Customer TO: details, freeing ~7 rows

  const baseFooterReserve =
    prefix === 'SUPPLIER_RFQ'
      ? 4.5
      : prefix === 'PI' || prefix === 'CI'
      ? options?.hasBankDetails !== false
        ? 9.5
        : 7.5
      : prefix === 'PL' || prefix === 'DN'
      ? 7.5
      : 7.0;
  const footerReserve = baseFooterReserve + (options?.hasRemarks ? 1.2 : 0);

  // Greedy pagination across pages using pure item capacity first
  const rawChunks: { startIndex: number; items: T[]; weight: number; capacity: number }[] = [];
  let cursor = 0;
  let pageIdx = 0;

  while (cursor < rows.length) {
    const cap = pageIdx === 0 ? PAGE1_CAPACITY : CONT_CAPACITY;
    const chunk: T[] = [];
    const startIndex = cursor;
    let weight = 0;

    while (cursor < rows.length) {
      const w = estimateRowLineWeight(rows[cursor]);
      if (chunk.length > 0 && weight + w > cap) break;
      chunk.push(rows[cursor]);
      weight += w;
      cursor++;
    }

    rawChunks.push({ startIndex, items: chunk, weight, capacity: cap });
    pageIdx++;
  }

  // Ensure the last page has room for the Totals + Relocated Terms/Shipment/Bank footer block
  const last = rawChunks[rawChunks.length - 1];
  if (last.weight + footerReserve > last.capacity) {
    // Try shifting trailing rows from the last item page onto a new final summary page
    const moved: T[] = [];
    let movedWeight = 0;
    while (last.items.length > 1 && last.weight + footerReserve > last.capacity) {
      // Shift up to 2 trailing rows so the final summary page looks balanced with line items above totals
      if (moved.length >= 2) break;
      const popped = last.items.pop()!;
      const w = estimateRowLineWeight(popped);
      last.weight -= w;
      moved.unshift(popped);
      movedWeight += w;
    }

    // Re-check: if shifting 1-2 items freed enough space AND original last page wouldn't have overflowed? No, original overflowed with footerReserve,
    // so always create the next final page with the moved items (or an empty-items totals/terms continuation page if a single giant row filled the page).
    const nextStart = last.startIndex + last.items.length;
    if (movedWeight + footerReserve <= CONT_CAPACITY) {
      rawChunks.push({
        startIndex: nextStart,
        items: moved,
        weight: movedWeight,
        capacity: CONT_CAPACITY,
      });
    } else {
      // Restore popped rows if even empty overflow is cleaner
      last.items.push(...moved);
      rawChunks.push({
        startIndex: last.startIndex + last.items.length,
        items: [],
        weight: 0,
        capacity: CONT_CAPACITY,
      });
    }
  }

  const totalPages = rawChunks.length;
  return rawChunks.map((c, idx) => ({
    pageNumber: idx + 1,
    totalPages,
    isFirstPage: idx === 0,
    isLastPage: idx === totalPages - 1,
    startIndex: c.startIndex,
    items: c.items,
  }));
}
