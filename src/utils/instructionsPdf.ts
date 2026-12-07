import { HELP_TOPICS } from '../constants/helpTopics';
import { CompanyProfile, ThemePalette } from '../types/procurement';
import { shareOrDownloadBlob } from './platform';

const PAGE_W = 595; // A4 Portrait width in pt
const PAGE_H = 842; // A4 Portrait height in pt
const MARGIN = 42;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM_LIMIT = PAGE_H - 48;

function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || '#1B365D').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? +(r / 255).toFixed(4) : 0.1,
    Number.isFinite(g) ? +(g / 255).toFixed(4) : 0.2,
    Number.isFinite(b) ? +(b / 255).toFixed(4) : 0.36,
  ];
}

function pdfSafeText(input: string): string {
  return (input || '')
    .replace(/\u2192/g, '->')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\u2022|\u00b7/g, '|')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u20AC/g, 'EUR ')
    .replace(/\u2610/g, '[ ]')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function approxCharWidth(ch: string, fontSize: number, bold = false): number {
  if (ch === ' ') return 0.28 * fontSize;
  if (ch >= 'A' && ch <= 'Z') return (bold ? 0.72 : 0.67) * fontSize;
  if (ch >= '0' && ch <= '9') return 0.56 * fontSize;
  return (bold ? 0.58 : 0.49) * fontSize;
}

function approxTextWidth(text: string, fontSize: number, bold = false): number {
  let w = 0;
  for (const ch of text) {
    w += approxCharWidth(ch, fontSize, bold);
  }
  return w;
}

function wrapText(text: string, maxWidth: number, fontSize: number, bold = false): string[] {
  const clean = pdfSafeText(text).replace(/\\\\/g, '\\').replace(/\\\(/g, '(').replace(/\\\)/g, ')');
  const paragraphs = clean.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (approxTextWidth(candidate, fontSize, bold) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (approxTextWidth(word, fontSize, bold) <= maxWidth) {
          current = word;
        } else {
          // Break overly long unspaced token (like URLs)
          let part = '';
          for (const ch of word) {
            if (approxTextWidth(part + ch, fontSize, bold) <= maxWidth) {
              part += ch;
            } else {
              if (part) lines.push(part);
              part = ch;
            }
          }
          current = part;
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [''];
}

class ManualPdfWriter {
  private pages: string[][] = [];
  private current: string[] = [];
  private cursorY = MARGIN;
  private companyName: string;
  private primaryColor: string;
  private primaryTextColor: string;
  private generatedAt: string;

  constructor(company: CompanyProfile, theme: ThemePalette, generatedAt: string) {
    this.companyName = company.name || 'Grand Group';
    this.primaryColor = theme.primary || '#1B365D';
    this.primaryTextColor = theme.primaryText || '#FFFFFF';
    this.generatedAt = generatedAt;
    this.startPage(true);
  }

  private y(topY: number): number {
    return +(PAGE_H - topY).toFixed(2);
  }

  private rect(
    x: number,
    topY: number,
    w: number,
    h: number,
    fillHex?: string,
    strokeHex?: string,
    lineWidth = 0.7
  ): void {
    const ops: string[] = ['q'];
    if (fillHex) {
      const [r, g, b] = hexToRgb(fillHex);
      ops.push(`${r} ${g} ${b} rg`);
    }
    if (strokeHex) {
      const [r, g, b] = hexToRgb(strokeHex);
      ops.push(`${r} ${g} ${b} RG`);
      ops.push(`${lineWidth} w`);
    }
    const bottomY = +(PAGE_H - topY - h).toFixed(2);
    ops.push(`${x.toFixed(2)} ${bottomY} ${w.toFixed(2)} ${h.toFixed(2)} re`);
    if (fillHex && strokeHex) ops.push('B');
    else if (fillHex) ops.push('f');
    else ops.push('S');
    ops.push('Q');
    this.current.push(ops.join(' '));
  }

  private line(x1: number, topY1: number, x2: number, topY2: number, strokeHex = '#E2E8F0', lineWidth = 0.65): void {
    const [r, g, b] = hexToRgb(strokeHex);
    this.current.push(
      `q ${r} ${g} ${b} RG ${lineWidth} w ${x1.toFixed(2)} ${this.y(topY1)} m ${x2.toFixed(2)} ${this.y(topY2)} l S Q`
    );
  }

  private textRaw(
    str: string,
    x: number,
    topY: number,
    opts?: { size?: number; bold?: boolean; color?: string; align?: 'left' | 'right' }
  ): void {
    const size = opts?.size ?? 9;
    const bold = opts?.bold ?? false;
    const color = opts?.color ?? '#0F172A';
    const align = opts?.align ?? 'left';
    const safe = pdfSafeText(str);
    const estW = approxTextWidth(str, size, bold);
    const drawX = align === 'right' ? x - estW : x;
    const [r, g, b] = hexToRgb(color);
    const fontKey = bold ? '/F2' : '/F1';
    const baselineY = +(PAGE_H - topY - size * 0.82).toFixed(2);
    this.current.push(
      `BT ${fontKey} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${drawX.toFixed(2)} ${baselineY} Tm (${safe}) Tj ET`
    );
  }

  private startPage(isCover: boolean): void {
    this.current = [];
    this.pages.push(this.current);
    if (isCover) {
      this.rect(MARGIN, 26, CONTENT_W, 56, this.primaryColor);
      this.textRaw(this.companyName.toUpperCase(), MARGIN + 14, 37, {
        size: 13,
        bold: true,
        color: this.primaryTextColor,
      });
      this.textRaw('PROCUREMENT & TRADE WORKFLOW USER MANUAL', MARGIN + 14, 56, {
        size: 9.5,
        bold: true,
        color: '#E2E8F0',
      });
      this.textRaw(`Updated ${this.generatedAt}`, PAGE_W - MARGIN - 14, 42, {
        size: 8,
        color: '#E2E8F0',
        align: 'right',
      });
      this.cursorY = 96;
    } else {
      this.rect(MARGIN, 24, CONTENT_W, 24, this.primaryColor);
      this.textRaw(`${this.companyName} | Procurement User Guide & Reference`, MARGIN + 10, 31, {
        size: 8.5,
        bold: true,
        color: this.primaryTextColor,
      });
      this.textRaw(this.generatedAt, PAGE_W - MARGIN - 10, 31, {
        size: 7.5,
        color: '#E2E8F0',
        align: 'right',
      });
      this.cursorY = 60;
    }
  }

  ensureSpace(neededHeight: number): void {
    if (this.cursorY + neededHeight > BOTTOM_LIMIT) {
      this.startPage(false);
    }
  }

  addSectionBanner(tag: string, title: string, accentBg = '#F1F5F9', accentStroke = '#CBD5E1'): void {
    const titleLines = wrapText(title, CONTENT_W - 20, 11.5, true);
    const boxH = 22 + titleLines.length * 14;
    this.ensureSpace(boxH + 10);
    this.rect(MARGIN, this.cursorY, CONTENT_W, boxH, accentBg, accentStroke, 0.8);
    this.rect(MARGIN, this.cursorY, 4, boxH, this.primaryColor);
    this.textRaw(tag.toUpperCase(), MARGIN + 12, this.cursorY + 6, {
      size: 7.5,
      bold: true,
      color: this.primaryColor,
    });
    titleLines.forEach((ln, idx) => {
      this.textRaw(ln, MARGIN + 12, this.cursorY + 17 + idx * 14, {
        size: 11.5,
        bold: true,
        color: '#0F172A',
      });
    });
    this.cursorY += boxH + 8;
  }

  addSubHeading(title: string, color = '#0F172A'): void {
    this.ensureSpace(24);
    this.textRaw(title, MARGIN, this.cursorY + 2, { size: 9.5, bold: true, color });
    this.line(MARGIN, this.cursorY + 15, PAGE_W - MARGIN, this.cursorY + 15, '#E2E8F0', 0.6);
    this.cursorY += 20;
  }

  addParagraph(text: string, opts?: { size?: number; bold?: boolean; color?: string; indent?: number }): void {
    const size = opts?.size ?? 8.8;
    const bold = opts?.bold ?? false;
    const color = opts?.color ?? '#334155';
    const indent = opts?.indent ?? 0;
    const lineH = size + 3.6;
    const lines = wrapText(text, CONTENT_W - indent, size, bold);
    for (const ln of lines) {
      this.ensureSpace(lineH + 2);
      if (ln) {
        this.textRaw(ln, MARGIN + indent, this.cursorY, { size, bold, color });
      }
      this.cursorY += lineH;
    }
    this.cursorY += 3;
  }

  addCalloutBox(
    label: string,
    bodyLines: string[],
    opts?: { fill?: string; stroke?: string; bar?: string; labelColor?: string }
  ): void {
    const fill = opts?.fill ?? '#F8FAFC';
    const stroke = opts?.stroke ?? '#CBD5E1';
    const bar = opts?.bar ?? this.primaryColor;
    const labelColor = opts?.labelColor ?? '#0F172A';
    const wrapped: string[] = [];
    bodyLines.forEach((b) => {
      wrapText(b, CONTENT_W - 24, 8.5, false).forEach((ln) => wrapped.push(ln));
    });
    const lineH = 11.5;
    const boxH = 22 + wrapped.length * lineH + 6;
    if (boxH < BOTTOM_LIMIT - 80) {
      this.ensureSpace(boxH + 6);
    } else {
      this.ensureSpace(46);
    }

    // If fits on current page draw bordered card; otherwise render cleanly across pages
    if (this.cursorY + boxH <= BOTTOM_LIMIT) {
      this.rect(MARGIN, this.cursorY, CONTENT_W, boxH, fill, stroke, 0.7);
      this.rect(MARGIN, this.cursorY, 3.5, boxH, bar);
      this.textRaw(label, MARGIN + 12, this.cursorY + 7, { size: 8.8, bold: true, color: labelColor });
      wrapped.forEach((ln, idx) => {
        this.textRaw(ln, MARGIN + 12, this.cursorY + 20 + idx * lineH, { size: 8.5, color: '#334155' });
      });
      this.cursorY += boxH + 8;
    } else {
      this.addSubHeading(label, labelColor);
      bodyLines.forEach((b) => this.addParagraph(b, { size: 8.5, indent: 8 }));
    }
  }

  addNumberedList(items: string[]): void {
    items.forEach((item, idx) => {
      const prefix = `${idx + 1}. `;
      const lines = wrapText(`${prefix}${item}`, CONTENT_W - 8, 8.6, false);
      const blockH = lines.length * 12 + 3;
      this.ensureSpace(blockH);
      lines.forEach((ln, lineIdx) => {
        this.textRaw(ln, MARGIN + (lineIdx === 0 ? 4 : 16), this.cursorY, {
          size: 8.6,
          color: '#1E293B',
        });
        this.cursorY += 12;
      });
      this.cursorY += 2;
    });
    this.cursorY += 3;
  }

  addBulletList(items: string[], bullet = '- '): void {
    items.forEach((item) => {
      const lines = wrapText(`${bullet}${item}`, CONTENT_W - 10, 8.5, false);
      const blockH = lines.length * 11.8 + 2;
      this.ensureSpace(blockH);
      lines.forEach((ln, lineIdx) => {
        this.textRaw(ln, MARGIN + (lineIdx === 0 ? 6 : 16), this.cursorY, {
          size: 8.5,
          color: '#334155',
        });
        this.cursorY += 11.8;
      });
    });
    this.cursorY += 3;
  }

  finalizeAndBuild(): Uint8Array {
    const total = this.pages.length;
    this.pages.forEach((stream, idx) => {
      const saved = this.current;
      this.current = stream;
      this.line(MARGIN, PAGE_H - 30, PAGE_W - MARGIN, PAGE_H - 30, '#CBD5E1', 0.6);
      this.textRaw(`${this.companyName} | How to Use & Troubleshooting Manual`, MARGIN, PAGE_H - 22, {
        size: 7.5,
        color: '#64748B',
      });
      this.textRaw(`Page ${idx + 1} of ${total}`, PAGE_W - MARGIN, PAGE_H - 22, {
        size: 7.5,
        bold: true,
        color: '#475569',
        align: 'right',
      });
      this.current = saved;
    });

    const encoder = new TextEncoder();
    const objects: string[] = [];
    const pageObjNums: number[] = [];
    const contentObjNums: number[] = [];

    let nextObj = 5;
    for (let i = 0; i < this.pages.length; i++) {
      pageObjNums.push(nextObj++);
      contentObjNums.push(nextObj++);
    }

    objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
    objects.push(
      `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`
    );
    objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
    objects.push(`4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`);

    for (let i = 0; i < this.pages.length; i++) {
      const streamBody = this.pages[i].join('\n');
      const streamBytes = encoder.encode(streamBody).length;
      objects.push(
        `${pageObjNums[i]} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjNums[i]} 0 R >>\nendobj\n`
      );
      objects.push(
        `${contentObjNums[i]} 0 obj\n<< /Length ${streamBytes} >>\nstream\n${streamBody}\nendstream\nendobj\n`
      );
    }

    const chunks: Uint8Array[] = [];
    const offsets: number[] = [0];
    let cursor = 0;
    const pushStr = (s: string) => {
      const b = encoder.encode(s);
      chunks.push(b);
      cursor += b.length;
    };

    pushStr('%PDF-1.4\n');
    for (const obj of objects) {
      offsets.push(cursor);
      pushStr(obj);
    }

    const xrefPos = cursor;
    pushStr(`xref\n0 ${objects.length + 1}\n`);
    pushStr('0000000000 65535 f \n');
    for (let i = 1; i <= objects.length; i++) {
      pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    }
    pushStr(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

    const out = new Uint8Array(cursor);
    let pos = 0;
    for (const ch of chunks) {
      out.set(ch, pos);
      pos += ch.length;
    }
    return out;
  }
}

export function buildInstructionsPdfBytes(company: CompanyProfile, theme: ThemePalette): Uint8Array {
  const todayStr = new Date().toISOString().slice(0, 10);
  const pdf = new ManualPdfWriter(company, theme, todayStr);

  // Executive Quick Start
  pdf.addCalloutBox(
    'QUICK START: STANDALONE WORKFLOW & SHARED SEQUENCE NUMBERS',
    [
      '1. Standalone Install: No cloud sign-in or internet connection is required. Jobs, client records, custom columns, and registry entries save locally on your workstation.',
      '2. 1 Job = 1 Sequence Number: Issuing any first document on a job (usually Quotation QT) assigns #001 (e.g. QT-GG-001-2026). PI, PO, CI, PL, and DN on that same job reuse #001 automatically.',
      '3. Stage Flow: Supplier RFQ (optional) -> Internal Quote -> Price Calc -> QT -> PI -> Client PO -> Supplier PO & CI -> Packing List (PL) -> Delivery Note (DN).',
    ],
    { fill: '#F8FAFC', stroke: '#CBD5E1', bar: theme.primary }
  );

  // Explicit Dedicated Section: How "Blocking" Works
  pdf.addSectionBanner('SYSTEM CONTROLS', 'How "Blocking" Works (Dry Runs, Validation & Edit Locks)', '#FEF3C7', '#FDE68A');
  pdf.addParagraph(
    'The application uses three distinct control layers so office dry runs are never stalled by sequencing popups, while real customer and shipping paperwork cannot be issued with blank costs or weights:'
  );
  pdf.addCalloutBox(
    'LEVEL 1 - STAGE CHECKLISTS (NON-BLOCKING FOR DRY RUNS)',
    [
      'At the top of PI, PO, CI, PL, and DN sits an optional collapsible bar: "Workflow Stage Checklist (Optional | Dry-Run Non-Blocking)".',
      'It reminds staff of normal order milestones (e.g. QT before PI, Client PO confirmed before PO/CI, Supplier Paid + Packing List before PL), but NEVER stops you from opening tabs, previewing A4 pages, or issuing documents during office dry runs.',
    ],
    { fill: '#ECFDF5', stroke: '#A7F3D0', bar: '#059669', labelColor: '#065F46' }
  );
  pdf.addCalloutBox(
    'LEVEL 2 - MANDATORY FIELD VALIDATION (HARD BLOCK ON ISSUE BUTTON)',
    [
      'Clicking "Issue <Doc>" runs mandatory data-integrity checks (validateForIssue). If anything critical is missing, issuance is BLOCKED and red bullet alerts tell you the exact row and field to fix:',
      '- QT / PI / CI / PL / DN require an End User (Client). Supplier PO requires a Supplier Name.',
      '- At least 1 active item row with Description, UoM, and Qty > 0.',
      '- QT / PI / PO / CI require Supplier Unit Cost > 0 on every active row.',
      '- Air Freight: any row with Boxes > 0 MUST have L, W, and H (cm) filled so CBM freight is never undercharged.',
      '- Sea Freight (QT/PI/CI): requires at least one Container Count > 0 and Container Rate > 0.',
      '- Packing List (PL) & Delivery Note (DN): require Carton No. and Gross Wt (KG) > 0 on every active row; PL requires Ship Date; DN requires Delivery Date and Transport Ref.',
    ],
    { fill: '#FEF2F2', stroke: '#FECACA', bar: '#DC2626', labelColor: '#991B1B' }
  );
  pdf.addCalloutBox(
    'LEVEL 3 - POST-ISSUE FREEZE (BLOCKS ACCIDENTAL EDITS)',
    [
      'Once any document on a job is issued, line items, supplier costs, and master terms lock automatically so issued totals cannot silently drift.',
      'To change an issued document safely, click "Unlock to amend", enter the Admin Password, edit figures, and click "Save as Rev N" with a mandatory audit reason (min 5 characters).',
    ],
    { fill: '#FFFBEB', stroke: '#FDE68A', bar: '#D97706', labelColor: '#92400E' }
  );

  // Explicit Dedicated Section: LAN Shared Registry Sync
  pdf.addSectionBanner('MULTI-PC OFFICE NETWORK', 'Local LAN Shared Registry Sync: How It Works & Setup Guide', '#EFF6FF', '#BFDBFE');
  pdf.addParagraph(
    'By default, each computer runs 100% standalone. When two or more staff members issue documents from different computers in the same office and need sequential numbers (#001, #002, #003...) without collisions, enable the optional Local LAN Shared Registry Server.'
  );
  pdf.addCalloutBox(
    'WHAT SYNCS OVER LAN vs WHAT STAYS LOCAL ON EACH PC',
    [
      'SYNCS OVER LAN (stored in data/local-registry.json on the Host PC): Master Registry ledger - sequential numbers, issued Document Nos. (QT/PI/PO/CI/PL/DN-GG-###-YYYY), Client/Supplier name, Job Name, Currency, Amount, Timestamp, and VOID status.',
      'STAYS LOCAL ON EACH WORKSTATION: Draft quotes, full job line items, costing details, client directory, and logos. To hand a full editable job file from PC A to PC B, export the Job Workbook (.xlsx) or JSON Backup and open it on PC B.',
    ],
    { fill: '#EFF6FF', stroke: '#BFDBFE', bar: '#2563EB', labelColor: '#1E3A8A' }
  );
  pdf.addSubHeading('Exact 3-Step Office LAN Setup');
  pdf.addNumberedList([
    'HOST PC SETUP (1 designated office computer or local server): Build and run the server app ("npm run build" then "npm run start", or "npx tsx server.ts") on port 3000. Keep this server window running. Find the Host PC\'s local LAN IP address (run "ipconfig" on Windows / "ifconfig" on Mac, e.g. 192.168.1.50) and allow inbound TCP port 3000 in Windows Defender Firewall on the Private/Office network.',
    'STAFF PC CONFIGURATION (on every workstation including the Host browser): Open Master Registry -> check "Enable LAN Registry Sync" -> enter the Host URL (e.g. http://192.168.1.50:3000) -> keep "Auto-sync on startup & issue" ticked -> click "Sync Now".',
    'DAILY ISSUANCE & OFFLINE FALLBACK: Whenever a staff PC clicks "Issue Quotation" (or any doc), it contacts the Host PC to reserve the next atomic sequence (#001, #002...) immediately. If the Host PC is temporarily offline or unreachable, your workstation NEVER freezes - it issues locally and reconciles automatically the next time you click "Sync Now". VOID status always permanently overrides ISSUED across all PCs.',
  ]);

  // Complete Operational Topics from HELP_TOPICS
  HELP_TOPICS.forEach((topic) => {
    pdf.addSectionBanner(topic.category, topic.title);
    pdf.addParagraph(topic.summary, { bold: false, color: '#1E293B', size: 9 });
    pdf.addCalloutBox('When to Use & Data Flow', [topic.whenToUse]);

    pdf.addSubHeading('Step-by-Step Instructions');
    pdf.addNumberedList(topic.steps);

    if (topic.rules && topic.rules.length > 0) {
      pdf.addSubHeading('Rules, Formulas & Shortcuts');
      topic.rules.forEach((r) => {
        pdf.addCalloutBox(r.title, [r.detail]);
      });
    }

    if (topic.checklist && topic.checklist.length > 0) {
      pdf.addSubHeading('Verification Checklist');
      pdf.addBulletList(topic.checklist, '[ ] ');
    }

    if (topic.problems && topic.problems.length > 0) {
      pdf.addSubHeading('Troubleshooting & Fixes');
      topic.problems.forEach((p) => {
        pdf.addCalloutBox(
          `Problem: ${p.symptom}`,
          [`Why it happens: ${p.cause}`, `How to fix: ${p.fix}`],
          { fill: '#FFFDF7', stroke: '#E2E8F0', bar: '#D97706', labelColor: '#0F172A' }
        );
      });
    }
  });

  return pdf.finalizeAndBuild();
}

export async function exportInstructionsManualPdf(
  company: CompanyProfile,
  theme: ThemePalette
): Promise<string> {
  const todayStr = new Date().toISOString().slice(0, 10);
  const bytes = buildInstructionsPdfBytes(company, theme);
  const safePrefix = (company.name || 'GrandGroup')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  const filename = `${safePrefix || 'GrandGroup'}_How_To_Use_Manual_${todayStr}.pdf`;
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  await shareOrDownloadBlob(blob, filename, 'application/pdf');
  return filename;
}
