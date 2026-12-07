import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { estimateRowLineWeight, paginateTradeRows } from '../src/utils/pagination';
import { computeCellPasteWrites } from '../src/hooks/useCellRange';
import { calculateJob } from '../src/utils/calculations';
import { createBlankItemRow, createBlankJob, normalizeJob } from '../src/store/storage';
import { parseGenericSupplierXlsx } from '../src/utils/supplierQuoteParser';
import { buildInstructionsPdfBytes } from '../src/utils/instructionsPdf';
import { COMPANY_INFO, EXCEL_THEMES } from '../src/constants/themes';
import {
  getLocalRegistrySnapshot,
  issueOnLocalRegistry,
  syncLocalRegistry,
  voidOnLocalRegistry,
} from '../src/server/localRegistryStore';

describe('A4 trade document pagination', () => {
  test('empty rows produce a single first/last page', () => {
    const pages = paginateTradeRows([], 'PI');
    expect(pages.length).toBe(1);
    expect(pages[0].isFirstPage).toBe(true);
    expect(pages[0].isLastPage).toBe(true);
    expect(pages[0].items.length).toBe(0);
  });

  test('short job fits on 1 page including footer reserve', () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({
      requestedDescription: `Item ${i + 1}`,
      offeredDescription: `Offered ${i + 1}`,
    }));
    const pages = paginateTradeRows(rows, 'QT');
    expect(pages.length).toBe(1);
    expect(pages[0].items.length).toBe(5);
  });

  test('28 rows paginate beyond page 1 and guarantee footer room on final page', () => {
    const rows = Array.from({ length: 28 }, (_, i) => ({
      requestedDescription: `Valve assembly part #${i + 1}`,
      offeredDescription: `Valve assembly offered #${i + 1}`,
    }));
    const pages = paginateTradeRows(rows, 'PI', { hasBankDetails: true, hasRemarks: true });
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(pages[0].isFirstPage).toBe(true);
    expect(pages[0].items.length).toBe(16);
    expect(pages[1].isFirstPage).toBe(false);
    expect(pages[pages.length - 1].isLastPage).toBe(true);
    const totalRendered = pages.reduce((sum, p) => sum + p.items.length, 0);
    expect(totalRendered).toBe(28);
  });

  test('wrapped long descriptions increase row weight and trigger earlier page breaks', () => {
    const longDesc = 'High-pressure stainless steel flanged control valve with pneumatic actuator and positioner '.repeat(3);
    expect(estimateRowLineWeight({ requestedDescription: longDesc })).toBeGreaterThan(2);
    const rows = Array.from({ length: 12 }, () => ({
      requestedDescription: longDesc,
      offeredDescription: longDesc,
    }));
    const pages = paginateTradeRows(rows, 'PO');
    expect(pages.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Unlimited dynamic job rows & Excel parsing', () => {
  test('normalizeJob preserves 35 line items without 20-row cap', () => {
    const job = createBlankJob('Large 35-Row Tender');
    job.items = Array.from({ length: 35 }, (_, idx) => ({
      ...createBlankItemRow(17 + idx),
      requestedDescription: `Req ${idx + 1}`,
      offeredDescription: `Off ${idx + 1}`,
      uom: 'PCS',
      qty: idx + 1,
    }));
    const normalized = normalizeJob(JSON.parse(JSON.stringify(job)));
    expect(normalized.items.length).toBe(35);
    expect(normalized.items[34].requestedDescription).toBe('Req 35');
    expect(normalized.items[34].rowNumber).toBe(17 + 34);
  });

  test('parseGenericSupplierXlsx imports 32 rows without truncation', () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('SUPPLIER RFQ');
    ws.addRow(['No.', 'Description', 'UoM', 'Qty', 'Unit price', 'Total']);
    for (let i = 1; i <= 32; i++) {
      ws.addRow([i, `Dynamic Spare Part ${i}`, 'PCS', i * 2, 10.5, i * 21]);
    }
    const parsed = parseGenericSupplierXlsx(wb as never, 'large_32_rows.xlsx');
    expect(parsed.items.length).toBe(32);
    expect(parsed.items[31].description).toBe('Dynamic Spare Part 32');
    expect(parsed.items[31].qty).toBe(64);
  });
});

describe('Local LAN shared registry store', () => {
  const dataDir = path.resolve(process.cwd(), 'data');
  const dataFile = path.join(dataDir, 'local-registry.json');
  let hadExisting = false;
  let existingContent = '';

  beforeAll(async () => {
    try {
      existingContent = await fs.readFile(dataFile, 'utf8');
      hadExisting = true;
    } catch {
      hadExisting = false;
    }
    await fs.rm(dataFile, { force: true });
  });

  afterAll(async () => {
    if (hadExisting) {
      await fs.mkdir(dataDir, { recursive: true });
      await fs.writeFile(dataFile, existingContent, 'utf8');
    } else {
      await fs.rm(dataFile, { force: true });
    }
  });

  test('issues atomic sequence, syncs entries, and persists permanent VOID status', async () => {
    const res1 = await issueOnLocalRegistry({
      sequence: 1,
      docNumber: 'QT-GG-001-2026',
      prefix: 'QT',
      year: 2026,
      jobId: 'job-test-lan-1',
      jobName: 'LAN Test Job 1',
      customer: 'AIAA',
      counterpartyRole: 'CLIENT',
      rfqRef: 'RFQ-100',
      currency: 'USD',
      amount: 1200,
      issuedBy: 'Tester',
      issuedAt: '2026-12-01T10:00:00.000Z',
      status: 'ISSUED',
    });
    expect(res1.entry.docNumber).toBe('QT-GG-001-2026');
    expect(res1.snapshot.nextSequence).toBe(2);

    const synced = await syncLocalRegistry([
      {
        sequence: 2,
        docNumber: 'PI-GG-002-2026',
        prefix: 'PI',
        year: 2026,
        jobId: 'job-test-lan-2',
        jobName: 'LAN Test Job 2',
        customer: 'AIAA',
        counterpartyRole: 'CLIENT',
        rfqRef: 'RFQ-101',
        currency: 'USD',
        amount: 2500,
        issuedBy: 'Tester',
        issuedAt: '2026-12-01T10:05:00.000Z',
        status: 'ISSUED',
      },
    ]);
    expect(synced.entries.length).toBe(2);
    expect(synced.nextSequence).toBe(3);

    const voided = await voidOnLocalRegistry('QT-GG-001-2026', 'Cancelled by client');
    expect(voided.entry?.status).toBe('VOID');

    // Re-syncing an ISSUED copy must NOT un-void
    const afterSync = await syncLocalRegistry([{ ...res1.entry, status: 'ISSUED' }]);
    const qt = afterSync.entries.find((e) => e.docNumber === 'QT-GG-001-2026');
    expect(qt?.status).toBe('VOID');

    const finalSnap = await getLocalRegistrySnapshot();
    expect(finalSnap.entries.length).toBe(2);
  });
});

describe('Flexible cell & row copy/paste matrix', () => {
  const rowOrder = [17, 18, 19, 20, 21];
  const cols: Record<number, string> = {
    1: 'requestedDescription',
    2: 'offeredDescription',
    3: 'uom',
    4: 'qty',
  };
  const fieldAt = (ci: number) => cols[ci] ?? null;

  test('single copied cell broadcasts across multiple selected rows on column 1', () => {
    const writes = computeCellPasteWrites({
      text: 'EORETJORJ',
      box: { r0: 1, r1: 4, c0: 1, c1: 1 },
      rowOrder,
      fieldAt,
    });
    expect(writes).toEqual([
      { rowNumber: 18, field: 'requestedDescription', text: 'EORETJORJ' },
      { rowNumber: 19, field: 'requestedDescription', text: 'EORETJORJ' },
      { rowNumber: 20, field: 'requestedDescription', text: 'EORETJORJ' },
      { rowNumber: 21, field: 'requestedDescription', text: 'EORETJORJ' },
    ]);
  });

  test('multiple cells in one row paste across multiple selected rows even when dragging only 1 column', () => {
    const writes = computeCellPasteWrites({
      text: 'Seal Kit\tHydraulic Seal Kit\tSET\t10',
      box: { r0: 1, r1: 3, c0: 1, c1: 1 },
      rowOrder,
      fieldAt,
    });
    expect(writes.length).toBe(12);
    expect(writes.filter((w) => w.rowNumber === 18)).toEqual([
      { rowNumber: 18, field: 'requestedDescription', text: 'Seal Kit' },
      { rowNumber: 18, field: 'offeredDescription', text: 'Hydraulic Seal Kit' },
      { rowNumber: 18, field: 'uom', text: 'SET' },
      { rowNumber: 18, field: 'qty', text: '10' },
    ]);
    expect(writes.filter((w) => w.rowNumber === 20).map((w) => w.text)).toEqual([
      'Seal Kit',
      'Hydraulic Seal Kit',
      'SET',
      '10',
    ]);
  });

  test('multiple copied rows tile cleanly across larger target row selection', () => {
    const writes = computeCellPasteWrites({
      text: 'Item A\tPCS\nItem B\tSET',
      box: { r0: 0, r1: 3, c0: 2, c1: 3 },
      rowOrder,
      fieldAt,
    });
    expect(writes.map((w) => `${w.rowNumber}:${w.field}=${w.text}`)).toEqual([
      '17:offeredDescription=Item A',
      '17:uom=PCS',
      '18:offeredDescription=Item B',
      '18:uom=SET',
      '19:offeredDescription=Item A',
      '19:uom=PCS',
      '20:offeredDescription=Item B',
      '20:uom=SET',
    ]);
  });
});

describe('Freight loading, fixed 5% VAT, and inland transport calculations', () => {
  test('air freight applies loading charge % and VAT is fixed at 5% or 0%', () => {
    const job = createBlankJob('Air Freight + Fixed VAT');
    job.items[0] = {
      ...job.items[0],
      requestedDescription: 'Filter Kit',
      offeredDescription: 'Filter Kit',
      uom: 'PCS',
      qty: 2,
      supplierUnitCost: 100,
      boxes: 1,
      boxLengthCm: 100,
      boxWidthCm: 100,
      boxHeightCm: 100, // 1 CBM
      kgPerBox: 10,
    };
    job.freight.mode = 'air';
    job.freight.ratePerCbm = 1000;
    job.freight.ratePerKg = 2;
    job.freight.docChargePct = 0.1;
    job.freight.loadingChargePct = 0.05;
    job.freight.freightMarkupPct = 0.2;
    job.freight.selectedMarkupPct = 0.2;
    job.controls.includeVat = true;
    job.controls.vatRate = 0.15; // legacy/non-5% value must be ignored

    const withVat = calculateJob(job);
    expect(withVat.effectiveVatRate).toBe(0.05);
    expect(withVat.rows[0].activeUnitPrice).toBe(126); // 100 * 1.2 * 1.05
    expect(withVat.baseFreight).toBe(1000);
    expect(withVat.docChargeAmount).toBe(100);
    expect(withVat.loadingChargeAmount).toBe(50);
    expect(withVat.freightWithDoc).toBe(1150);
    expect(withVat.customerFreight).toBe(1380);

    job.controls.includeVat = false;
    const withoutVat = calculateJob(job);
    expect(withoutVat.effectiveVatRate).toBe(0);
    expect(withoutVat.rows[0].activeUnitPrice).toBe(120);
  });

  test('inland transport cost is added only when toggled on and persists across normalizeJob', () => {
    const job = createBlankJob('Inland Transport Job');
    job.freight.mode = 'air';
    job.freight.ratePerCbm = 1000;
    job.freight.docChargePct = 0.1;
    job.freight.loadingChargePct = 0.05;
    job.freight.freightMarkupPct = 0.1;
    job.freight.inlandTransportCost = 300;
    job.freight.includeInlandTransport = false;
    job.items[0] = {
      ...job.items[0],
      requestedDescription: 'Pump',
      uom: 'PCS',
      qty: 1,
      supplierUnitCost: 500,
      boxes: 1,
      boxLengthCm: 100,
      boxWidthCm: 100,
      boxHeightCm: 100,
    };

    const offCalc = calculateJob(job);
    expect(offCalc.inlandTransportAmount).toBe(0);
    expect(offCalc.freightWithDoc).toBe(1150);
    expect(offCalc.customerFreight).toBe(1265);

    job.freight.includeInlandTransport = true;
    const normalized = normalizeJob(JSON.parse(JSON.stringify(job)));
    expect(normalized.freight.includeInlandTransport).toBe(true);
    expect(normalized.freight.inlandTransportCost).toBe(300);

    const onCalc = calculateJob(normalized);
    expect(onCalc.inlandTransportAmount).toBe(300);
    expect(onCalc.freightWithDoc).toBe(1450);
    expect(onCalc.customerFreight).toBe(1595);
  });
});

describe('How-to-Use PDF Manual Generator', () => {
  test('generates a valid multi-page A4 PDF containing Blocking and LAN Sync sections', () => {
    const bytes = buildInstructionsPdfBytes(
      {
        ...COMPANY_INFO,
        logoDataUrl: '',
        endUsers: [],
        endUserAddresses: {},
      },
      EXCEL_THEMES.v1
    );
    const text = new TextDecoder().decode(bytes);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('%%EOF');
    expect(text).toContain('How "Blocking" Works');
    expect(text).toContain('Local LAN Shared Registry Sync');
    expect(text).toContain('Exact 3-Step Office LAN Setup');
    expect(text).toContain('Page 1 of');
  });
});


