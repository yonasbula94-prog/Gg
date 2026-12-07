import React, { useMemo, useState } from 'react';
import ExcelJS from 'exceljs';
import { FileSpreadsheet, Plus, Printer, RotateCcw, Trash2, Upload, ZoomIn, ZoomOut } from 'lucide-react';
import { CURRENCY_OPTIONS, INCOTERM_OPTIONS, UOM_OPTIONS } from '../constants/themes';
import { useRowSelection } from '../hooks/useRowSelection';
import { useCellRange } from '../hooks/useCellRange';
import { exportSupplierRfqXlsx } from '../utils/excelEngine';
import { CompanyProfile, JobItemRow, ProcurementJob, SupplierRfqData, ThemePalette } from '../types/procurement';
import { paginateTradeRows } from '../utils/pagination';
import { ParsedQuoteItem, parseFlexibleNumber, parseGenericSupplierXlsx, parseSupplierPdfFile } from '../utils/supplierQuoteParser';
import { PasteIntoRows } from './PasteIntoRows';
import { RowCopyControls, CellRangeBar, pickFields } from './RowCopyControls';

interface SupplierRfqViewProps {
  job: ProcurementJob;
  company: CompanyProfile;
  theme: ThemePalette;
  onUpdateRfq: (patch: Partial<SupplierRfqData>) => void;
  onUpdateItem: (rowNumber: number, patch: Partial<JobItemRow>) => void;
  onAddRows?: (count?: number) => void;
  /** Fills empty item rows, in order, and expands dynamically when needed. Existing rows are never overwritten. */
  onFillEmptyRows: (items: { requestedDescription: string; uom: string; qty: number | null }[]) => void;
  onNotify: (msg: string) => void;
}

const isEmptyRow = (it: { requestedDescription: string; offeredDescription: string }) =>
  !it.requestedDescription.trim() && !it.offeredDescription.trim();

const ZOOM_PRESETS = [50, 75, 90, 100, 125, 150];

/**
 * Supplier RFQ: a request for quotation sent to suppliers, built manually or from the end-user RFQ.
 * The end-user's name is hidden by default. Prints across automatic A4 pages on the company letterhead.
 */
export const SupplierRfqView: React.FC<SupplierRfqViewProps> = ({
  job,
  company,
  theme,
  onUpdateRfq,
  onUpdateItem,
  onAddRows,
  onFillEmptyRows,
  onNotify,
}) => {
  const rfq: SupplierRfqData = job.supplierRfq ?? {
    rfqNumber: '',
    supplierName: '',
    supplierAddress: '',
    supplierContact: '',
    supplierEmail: '',
    responseDueDate: '',
    showEndUser: false,
    sourceName: '',
    currency: '',
    incoterm: '',
    destination: '',
  };
  const [uploaded, setUploaded] = useState<ParsedQuoteItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [docZoom, setDocZoom] = useState<number>(100);
  const [bulkUom, setBulkUom] = useState('');
  const rowSel = useRowSelection<number>();

  const items = useMemo(() => job.items.filter((it) => !isEmptyRow(it)), [job.items]);
  const emptyRowCount = job.items.length - items.length;
  const selectableRowIds = useMemo(() => job.items.map((it) => it.rowNumber), [job.items]);
  const rfqFieldAt: Record<number, keyof JobItemRow> = {
    1: 'requestedDescription',
    2: 'uom',
    3: 'qty',
  };
  const cellRange = useCellRange({
    tableKey: 'supplier-rfq',
    rowOrder: selectableRowIds,
    fieldAt: (ci) => (rfqFieldAt[ci] ? (rfqFieldAt[ci] as string) : null),
    readCell: (rn, field) => {
      const item = job.items.find((i) => i.rowNumber === rn);
      const v = item ? (item as unknown as Record<string, unknown>)[field] : null;
      return v === null || v === undefined ? '' : String(v);
    },
    writeCell: (rn, field, text) => {
      if (field === 'uom') {
        const match = UOM_OPTIONS.find((u) => u.toLowerCase() === text.trim().toLowerCase());
        onUpdateItem(rn, { uom: match || text.trim() });
        return;
      }
      if (field === 'qty') {
        onUpdateItem(rn, { qty: parseFlexibleNumber(text) });
        return;
      }
      if (field === 'requestedDescription') {
        const existing = job.items.find((i) => i.rowNumber === rn);
        onUpdateItem(rn, {
          requestedDescription: text,
          ...(existing?.offeredDescription ? {} : { offeredDescription: text }),
        });
      }
    },
  });
  const today = new Date().toISOString().slice(0, 10);
  const rfqNumber =
    rfq.rfqNumber || (job.jobSequence ? `SRFQ-${String(job.jobSequence).padStart(3, '0')}` : 'SRFQ-—');
  const endUser = job.controls.endUserSelect === 'OTHER' ? job.controls.customEndUser : job.controls.endUserSelect;
  const currency = rfq.currency || job.controls.currency || 'USD';
  const incoterm = rfq.incoterm || job.controls.incoterm || '';
  const destination = rfq.destination || job.controls.destination || '';

  const pages = useMemo(() => paginateTradeRows(items, 'SUPPLIER_RFQ'), [items]);

  const handleFile = async (file: File) => {
    setBusy(true);
    try {
      const quote = file.name.toLowerCase().endsWith('.pdf')
        ? await parseSupplierPdfFile(file)
        : parseGenericSupplierXlsx(
            await (async () => {
              const wb = new ExcelJS.Workbook();
              await wb.xlsx.load(await file.arrayBuffer());
              return wb;
            })(),
            file.name
          );
      const parsed = quote.items.filter((i) => i.description && i.description.trim());
      if (parsed.length === 0) {
        setUploaded(null);
        onNotify('No item lines were found in that file. Try the .xlsx version of the end-user RFQ.');
        return;
      }
      setUploaded(parsed);
      onUpdateRfq({ sourceName: file.name });
    } catch {
      setUploaded(null);
      onNotify('Could not read that file. Upload the end-user RFQ as .pdf or .xlsx.');
    } finally {
      setBusy(false);
    }
  };

  const fillFromUpload = () => {
    if (!uploaded) return;
    onFillEmptyRows(
      uploaded.map((i) => ({
        requestedDescription: i.description.trim(),
        uom: i.uom || 'PCS',
        qty: i.qty,
      }))
    );
    onNotify(
      `Populated ${uploaded.length} item row${uploaded.length === 1 ? '' : 's'} from ${rfq.sourceName || 'the uploaded RFQ'}.`
    );
    setUploaded(null);
  };

  const applyBulkRows = (patch: Partial<JobItemRow>) => {
    rowSel.selected.forEach((rn) => onUpdateItem(rn, patch));
  };

  const field = (label: string, value: string, onChange: (v: string) => void, placeholder = '') => (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-slate-600">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
      />
    </label>
  );

  return (
    <div className="space-y-5">
      {/* Controls & Manual RFQ Item Entry (not printed) */}
      <div className="no-print rounded-lg border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Supplier RFQ</h2>
            <p className="text-xs text-slate-500">
              Enter line items manually below or upload an end-user RFQ (.pdf / .xlsx). End-user name stays hidden unless enabled.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer min-h-[40px]">
              <Upload className="w-3.5 h-3.5" />
              <span>{busy ? 'Reading file…' : 'Upload end-user RFQ (.pdf / .xlsx)'}</span>
              <input
                type="file"
                accept=".pdf,.xlsx,application/pdf"
                className="hidden"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFile(f);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold text-white hover:opacity-90 cursor-pointer min-h-[40px]"
              style={{ backgroundColor: theme.primary }}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save as PDF</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const file = await exportSupplierRfqXlsx(job, theme, company);
                  onNotify(`Downloaded ${file}`);
                } catch {
                  onNotify('Could not build the Supplier RFQ workbook.');
                }
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer min-h-[40px]"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
        </div>

        {uploaded && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <span>
              Found {uploaded.length} item line{uploaded.length === 1 ? '' : 's'} in {rfq.sourceName}. {emptyRowCount} empty row{emptyRowCount === 1 ? '' : 's'} available (new rows will be appended automatically if needed). Existing rows are not overwritten.
            </span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setUploaded(null)} className="rounded border border-amber-300 bg-white px-3 py-1.5 font-medium cursor-pointer">
                Cancel
              </button>
              <button type="button" onClick={fillFromUpload} className="rounded bg-amber-900 px-3 py-1.5 font-semibold text-white cursor-pointer">
                Populate RFQ rows
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {field('Supplier name', rfq.supplierName, (v) => onUpdateRfq({ supplierName: v }))}
          {field('Supplier contact person', rfq.supplierContact, (v) => onUpdateRfq({ supplierContact: v }))}
          {field('Supplier address', rfq.supplierAddress, (v) => onUpdateRfq({ supplierAddress: v }))}
          {field('Supplier email', rfq.supplierEmail, (v) => onUpdateRfq({ supplierEmail: v }))}
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600">Currency</span>
            <select
              value={rfq.currency || job.controls.currency || 'USD'}
              onChange={(e) => onUpdateRfq({ currency: e.target.value })}
              className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              {CURRENCY_OPTIONS.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600">Incoterm</span>
            <select
              value={rfq.incoterm || job.controls.incoterm || ''}
              onChange={(e) => onUpdateRfq({ incoterm: e.target.value })}
              className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              {INCOTERM_OPTIONS.map((inc) => (
                <option key={inc} value={inc}>{inc}</option>
              ))}
            </select>
          </label>
          {field('Delivery destination', rfq.destination || job.controls.destination, (v) => onUpdateRfq({ destination: v }))}
          {field('RFQ number', rfq.rfqNumber, (v) => onUpdateRfq({ rfqNumber: v }), rfqNumber)}
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-600">Quotes due by</span>
            <input
              type="date"
              value={rfq.responseDueDate}
              onChange={(e) => onUpdateRfq({ responseDueDate: e.target.value })}
              className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </label>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={rfq.showEndUser}
            onChange={(e) => onUpdateRfq({ showEndUser: e.target.checked })}
          />
          Show the end-user name on this RFQ
        </label>

        {/* Manual Inline RFQ Schedule Editor */}
        <div className="pt-3 border-t border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                Manual RFQ Item Schedule ({items.length} / {job.items.length} rows)
              </h3>
              <p className="text-[11px] text-slate-500">
                Click or drag row numbers (#) to select rows (Shift/Ctrl supported). Edits sync across the job.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onAddRows && (
                <>
                  <button
                    type="button"
                    onClick={() => onAddRows(1)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+1 Row</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onAddRows(5)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+5 Rows</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {rowSel.count > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="font-semibold text-slate-900">
                {rowSel.count} row{rowSel.count === 1 ? '' : 's'} selected
              </span>
              <RowCopyControls
                page="SRFQ"
                selectedRows={rowSel.selected}
                readRow={(rn) =>
                  pickFields(
                    job.items.find((i) => i.rowNumber === rn),
                    ['requestedDescription', 'uom', 'qty']
                  )
                }
                onPaste={(rows) => rows.forEach((r) => onUpdateItem(r.rowNumber, r.fields))}
              />
              <span className="text-slate-300">|</span>
              <select
                value={bulkUom}
                onChange={(e) => setBulkUom(e.target.value)}
                className="min-h-[30px] rounded border border-slate-200 bg-white px-2"
              >
                <option value="">Set UoM…</option>
                {UOM_OPTIONS.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={!bulkUom}
                onClick={() => {
                  applyBulkRows({ uom: bulkUom });
                  setBulkUom('');
                }}
                className="rounded border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                Apply UoM
              </button>
              <button
                type="button"
                onClick={() =>
                  applyBulkRows({
                    requestedDescription: '',
                    offeredDescription: '',
                    uom: '',
                    qty: null,
                  })
                }
                className="rounded border border-red-200 bg-white px-2.5 py-1 font-medium text-red-700 hover:bg-red-50 cursor-pointer"
              >
                Clear selected
              </button>
              <PasteIntoRows
                rowIds={rowSel.selected}
                fields={[
                  { key: 'requestedDescription', label: 'Description', parse: (raw: string) => raw },
                  { key: 'uom', label: 'UoM', parse: (raw: string) => UOM_OPTIONS.find((u) => u.toLowerCase() === raw.trim().toLowerCase()) || raw.trim() },
                  { key: 'qty', label: 'Qty', parse: (raw: string) => parseFlexibleNumber(raw) ?? undefined },
                ]}
                onApply={(key, pairs) =>
                  pairs.forEach((p) => {
                    if (key === 'requestedDescription') {
                      onUpdateItem(p.rowId, {
                        requestedDescription: String(p.value ?? ''),
                      });
                    } else {
                      onUpdateItem(p.rowId, { [key]: p.value } as Partial<JobItemRow>);
                    }
                  })
                }
              />
              <button type="button" onClick={rowSel.clear} className="ml-auto text-slate-600 underline cursor-pointer">
                Deselect all
              </button>
            </div>
          )}

          <div className="overflow-x-auto sheet-scroll rounded-lg border border-slate-200">
            <CellRangeBar
              cellCount={cellRange.cellCount}
              selRows={cellRange.selRows}
              selCols={cellRange.selCols}
              copiedClip={cellRange.copiedClip}
              selectedRowCount={rowSel.count}
              onCopy={cellRange.copy}
              onPaste={cellRange.paste}
              onPasteIntoSelectedRows={() => cellRange.pasteIntoRows(rowSel.selected)}
              onClear={cellRange.clear}
            />
            <table className="w-full border-collapse text-xs" data-range-table="supplier-rfq">
              <thead>
                <tr style={{ backgroundColor: theme.primary, color: theme.primaryText }}>
                  <th
                    className="py-2 px-2 text-center w-12 font-semibold cursor-pointer select-none"
                    title="Click to select/deselect all rows"
                    onClick={() => rowSel.toggleAll(selectableRowIds)}
                  >
                    #
                  </th>
                  <th className="py-2 px-2.5 text-left font-semibold min-w-[260px]">Requested Description</th>
                  <th className="py-2 px-2 text-center font-semibold w-24">UoM</th>
                  <th className="py-2 px-2 text-right font-semibold w-24">Qty</th>
                  <th className="py-2 px-2 text-center font-semibold w-12">Clear</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {job.items.map((it, idx) => {
                  const isSel = rowSel.has(it.rowNumber);
                  return (
                    <tr
                      key={it.rowNumber}
                      className={isSel ? 'bg-blue-50/80' : idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}
                      onMouseEnter={() => rowSel.dragOver(it.rowNumber)}
                      onMouseDown={(e) => {
                        const td = (e.target as HTMLElement).closest('td');
                        if (td && td.cellIndex >= 1) cellRange.onCellDown(it.rowNumber, td.cellIndex, e);
                      }}
                      onMouseOver={(e) => {
                        const td = (e.target as HTMLElement).closest('td');
                        if (td && td.cellIndex >= 1) cellRange.onCellOver(it.rowNumber, td.cellIndex);
                      }}
                      data-row-number={it.rowNumber}
                    >
                      <td
                        className={`py-1 px-2 text-center font-mono-tabular select-none cursor-pointer transition-colors ${
                          isSel
                            ? 'bg-blue-600 text-white font-semibold'
                            : 'text-slate-500 hover:bg-slate-200/70'
                        }`}
                        title="Click or drag to select rows (Shift/Ctrl supported)"
                        onMouseDown={(e) => {
                          if (e.button === 0) {
                            e.preventDefault();
                            rowSel.handleSelectMouseDown(it.rowNumber, selectableRowIds, e);
                          }
                        }}
                      >
                        {idx + 1}
                      </td>
                      <td className="p-1">
                        <input
                          type="text"
                          value={it.requestedDescription}
                          placeholder={idx === 0 ? 'Enter item specification / description...' : ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            onUpdateItem(it.rowNumber, {
                              requestedDescription: val,
                              ...(it.offeredDescription ? {} : { offeredDescription: val }),
                            });
                          }}
                          className="w-full min-h-[34px] rounded border border-transparent hover:border-slate-300 focus:border-slate-900 bg-transparent focus:bg-white px-2 py-1 text-slate-900 focus:outline-none"
                        />
                      </td>
                      <td className="p-1">
                        <select
                          value={it.uom}
                          onChange={(e) => onUpdateItem(it.rowNumber, { uom: e.target.value })}
                          className="w-full min-h-[34px] rounded border border-transparent hover:border-slate-300 focus:border-slate-900 bg-transparent focus:bg-white px-1.5 py-1 text-center font-mono-tabular text-blue-700 focus:outline-none"
                        >
                          <option value="">—</option>
                          {UOM_OPTIONS.map((u) => (
                            <option key={u} value={u}>{u}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={it.qty ?? ''}
                          onChange={(e) => {
                            const v = e.target.value.trim();
                            onUpdateItem(it.rowNumber, { qty: v === '' ? null : Number(v) });
                          }}
                          className="w-full min-h-[34px] rounded border border-transparent hover:border-slate-300 focus:border-slate-900 bg-transparent focus:bg-white px-2 py-1 text-right font-mono-tabular text-blue-700 focus:outline-none"
                        />
                      </td>
                      <td className="p-1 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateItem(it.rowNumber, {
                              requestedDescription: '',
                              offeredDescription: '',
                              uom: '',
                              qty: null,
                            })
                          }
                          title="Clear row"
                          className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Isolated Document Zoom Toolbar (does not affect Sidebar or Top Bar) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs">
        <span className="font-medium text-slate-600">
          RFQ Preview · {pages.length} A4 {pages.length === 1 ? 'Page' : 'Pages'}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDocZoom((z) => Math.max(50, z - 10))}
            className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5 text-slate-700" />
          </button>
          <select
            value={ZOOM_PRESETS.includes(docZoom) ? docZoom : 'custom'}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) setDocZoom(v);
            }}
            aria-label="Supplier RFQ zoom percentage"
            className="min-h-[30px] rounded border border-slate-200 bg-white px-2 font-mono-tabular text-slate-800"
          >
            {ZOOM_PRESETS.map((p) => (
              <option key={p} value={p}>{p}%</option>
            ))}
            {!ZOOM_PRESETS.includes(docZoom) && (
              <option value="custom">{docZoom}%</option>
            )}
          </select>
          <button
            type="button"
            onClick={() => setDocZoom((z) => Math.min(150, z + 10))}
            className="p-1.5 rounded border border-slate-200 hover:bg-slate-50 cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5 text-slate-700" />
          </button>
          {docZoom !== 100 && (
            <button
              type="button"
              onClick={() => setDocZoom(100)}
              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Paginated A4 Printable Letter inside isolated zoom container */}
      <div className="doc-zoom-viewport overflow-auto rounded-lg border border-slate-200 bg-slate-100/70 p-4">
        <div
          id="rfq-print"
          className="doc-zoom-stage flex flex-col items-center gap-6"
          style={{ zoom: docZoom / 100 }}
        >
          {pages.map((slice) => (
            <div
              key={slice.pageNumber}
              className="a4-page w-full max-w-[900px] rounded-lg border border-slate-200 bg-white p-6 sm:p-10 text-slate-900 space-y-5 shadow-sm"
            >
              {/* Letterhead repeated on every page */}
              <header
                className="flex items-start justify-between gap-6 border-b-2 pb-4"
                style={{ borderColor: theme.primary }}
              >
                <div className="flex items-center gap-4 min-w-0">
                  {company.logoDataUrl && (
                    <img src={company.logoDataUrl} alt="" className="w-20 h-20 object-contain shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xl font-bold tracking-wide" style={{ color: theme.primary }}>
                      {company.name}
                    </div>
                    <div className="text-xs text-slate-600">{company.tagline}</div>
                  </div>
                </div>
                <div className="text-right text-[11px] leading-relaxed text-slate-600 shrink-0">
                  <div>{company.addressLine1}</div>
                  <div>{company.addressLine2}</div>
                  <div>{company.phone} · {company.email}</div>
                  <div>{company.trn}</div>
                  {slice.totalPages > 1 && (
                    <div className="mt-1 font-mono-tabular font-semibold text-slate-800">
                      Page {slice.pageNumber} of {slice.totalPages}
                    </div>
                  )}
                </div>
              </header>

              {/* Customer / Supplier TO block on Page 1 ONLY */}
              {slice.isFirstPage ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-6">
                    <div className="min-w-0 space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">To</div>
                      <div className="text-sm font-semibold">{rfq.supplierName || '—'}</div>
                      {rfq.supplierContact && <div className="text-sm">Attn: {rfq.supplierContact}</div>}
                      {rfq.supplierAddress && <div className="text-sm whitespace-pre-line">{rfq.supplierAddress}</div>}
                      {rfq.supplierEmail && <div className="text-sm">{rfq.supplierEmail}</div>}
                    </div>
                    <div className="text-xs space-y-1 min-w-[220px]">
                      <div className="text-base font-bold tracking-wide" style={{ color: theme.primary }}>
                        REQUEST FOR QUOTATION
                      </div>
                      <div><span className="text-slate-500">RFQ No.:</span> <span className="font-semibold">{rfqNumber}</span></div>
                      <div><span className="text-slate-500">Date:</span> {today}</div>
                      <div><span className="text-slate-500">Quotes due by:</span> {rfq.responseDueDate || '—'}</div>
                      <div><span className="text-slate-500">Your reference:</span> {job.controls.rfqRef || '—'}</div>
                      {rfq.showEndUser && endUser && <div><span className="text-slate-500">End user:</span> {endUser}</div>}
                    </div>
                  </div>

                  <p className="text-sm">
                    Please quote for the items below. Quote unit price and total in <strong>{currency}</strong>, delivered{' '}
                    <strong>{incoterm} {destination}</strong>, with lead time, validity and country of origin.
                    Include certificates of analysis or safety data sheets where they apply.
                  </p>
                </>
              ) : (
                <div className="flex items-center justify-between text-xs border-b border-slate-200 pb-2">
                  <span className="font-bold tracking-wide" style={{ color: theme.primary }}>
                    REQUEST FOR QUOTATION (Continued)
                  </span>
                  <span className="font-mono-tabular text-slate-600">
                    RFQ No.: {rfqNumber} · Page {slice.pageNumber} of {slice.totalPages}
                  </span>
                </div>
              )}

              {/* Repeating Table Header Row */}
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr style={{ backgroundColor: theme.primary, color: theme.primaryText }}>
                    <th className="py-2 px-2 text-center w-10">No.</th>
                    <th className="py-2 px-2 text-left">Description</th>
                    <th className="py-2 px-2 text-center w-16">UoM</th>
                    <th className="py-2 px-2 text-right w-16">Qty</th>
                    <th className="py-2 px-2 text-right w-28">Unit price ({currency})</th>
                    <th className="py-2 px-2 text-right w-28">Total ({currency})</th>
                  </tr>
                </thead>
                <tbody>
                  {slice.items.map((it, i) => (
                    <tr key={it.rowNumber} className="border-b border-slate-200">
                      <td className="py-2 px-2 text-center">{slice.startIndex + i + 1}</td>
                      <td className="py-2 px-2">{it.requestedDescription || it.offeredDescription}</td>
                      <td className="py-2 px-2 text-center">{it.uom}</td>
                      <td className="py-2 px-2 text-right font-mono-tabular">{it.qty ?? ''}</td>
                      <td className="py-2 px-2 h-9 border-l border-slate-200" />
                      <td className="py-2 px-2 h-9 border-l border-slate-200" />
                    </tr>
                  ))}
                  {slice.isFirstPage && items.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No items yet. Enter items in the Manual RFQ Item Schedule above or upload an end-user RFQ.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>

              {/* Final Page Signature Block */}
              {slice.isLastPage && (
                <div className="flex flex-wrap justify-between gap-6 pt-6 text-xs">
                  <div>
                    <div className="h-10 border-b border-slate-400 w-56" />
                    <div className="pt-1 text-slate-600">{job.controls.authorizedSignatory || 'Authorized signatory'}</div>
                    <div className="text-slate-500">{company.name}</div>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
