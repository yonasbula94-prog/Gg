import fs from 'node:fs/promises';
import path from 'node:path';
import type { RegistryEntry } from '../types/procurement.ts';

export interface LocalRegistrySnapshot {
  nextSequence: number;
  entries: RegistryEntry[];
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'local-registry.json');

let writeChain: Promise<unknown> = Promise.resolve();

function withStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => undefined);
  return next;
}

async function readStoreUnlocked(): Promise<LocalRegistrySnapshot> {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalRegistrySnapshot>;
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    const maxSeq = entries.reduce((m, e) => Math.max(m, e.sequence || 0), 0);
    const nextSequence = Math.max(
      typeof parsed.nextSequence === 'number' && Number.isFinite(parsed.nextSequence)
        ? parsed.nextSequence
        : 1,
      maxSeq + 1
    );
    return {
      nextSequence,
      entries,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return {
      nextSequence: 1,
      entries: [],
      updatedAt: new Date().toISOString(),
    };
  }
}

async function writeStoreUnlocked(snapshot: LocalRegistrySnapshot): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmpFile = `${DATA_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(snapshot, null, 2), 'utf8');
  await fs.rename(tmpFile, DATA_FILE);
}

export async function getLocalRegistrySnapshot(): Promise<LocalRegistrySnapshot> {
  return withStoreLock(() => readStoreUnlocked());
}

export function mergeRegistryLists(
  existing: RegistryEntry[],
  incoming: RegistryEntry[]
): RegistryEntry[] {
  const byDoc = new Map<string, RegistryEntry>();
  for (const e of existing) {
    if (e?.docNumber) byDoc.set(e.docNumber, e);
  }
  for (const e of incoming) {
    if (!e?.docNumber) continue;
    const prev = byDoc.get(e.docNumber);
    if (!prev) {
      byDoc.set(e.docNumber, e);
      continue;
    }
    // Preserve voiding permanence from either side
    const isVoided = Boolean(prev.status === 'VOID' || e.status === 'VOID');
    const revPrev = prev.revision ?? 1;
    const revNew = e.revision ?? 1;
    const chosen = revNew >= revPrev ? e : prev;
    byDoc.set(e.docNumber, {
      ...chosen,
      status: isVoided ? 'VOID' : chosen.status || 'ISSUED',
      voidReason: e.voidReason || prev.voidReason,
    });
  }
  return Array.from(byDoc.values()).sort((a, b) => {
    if (b.sequence !== a.sequence) return b.sequence - a.sequence;
    return b.issuedAt.localeCompare(a.issuedAt);
  });
}

export async function syncLocalRegistry(
  incomingEntries: RegistryEntry[],
  minNextSequence?: number
): Promise<LocalRegistrySnapshot> {
  return withStoreLock(async () => {
    const cur = await readStoreUnlocked();
    const merged = mergeRegistryLists(cur.entries, incomingEntries);
    const maxSeq = merged.reduce((m, e) => Math.max(m, e.sequence || 0), 0);
    const nextSequence = Math.max(cur.nextSequence, minNextSequence || 1, maxSeq + 1);
    const next: LocalRegistrySnapshot = {
      nextSequence,
      entries: merged,
      updatedAt: new Date().toISOString(),
    };
    await writeStoreUnlocked(next);
    return next;
  });
}

export async function issueOnLocalRegistry(entry: RegistryEntry): Promise<{
  entry: RegistryEntry;
  snapshot: LocalRegistrySnapshot;
}> {
  return withStoreLock(async () => {
    const cur = await readStoreUnlocked();
    const maxSeq = cur.entries.reduce((m, e) => Math.max(m, e.sequence || 0), 0);

    // Check if another entry already exists for same jobId + prefix (non-voided)
    const sameJobPrefix = cur.entries.find(
      (e) => e.jobId === entry.jobId && e.prefix === entry.prefix && e.status !== 'VOID'
    );
    if (sameJobPrefix) {
      return { entry: sameJobPrefix, snapshot: cur };
    }

    // Re-use jobSequence if this job already has entries on the LAN server; otherwise allocate atomically
    const existingJobEntry = cur.entries.find((e) => e.jobId === entry.jobId);
    let seq = entry.sequence;
    if (existingJobEntry) {
      seq = existingJobEntry.sequence;
    } else if (!seq || seq < cur.nextSequence) {
      seq = Math.max(cur.nextSequence, maxSeq + 1);
    }

    const parts = entry.docNumber.split('-');
    const year = parts.length >= 2 && /^\d{4}$/.test(parts[2] ?? parts[1]) ? (parts[2] && /^\d{4}$/.test(parts[2]) ? parts[2] : parts[1]) : String(new Date().getFullYear());
    const docNumber = `${entry.prefix}-GG-${String(seq).padStart(3, '0')}-${year}`;

    const finalEntry: RegistryEntry = {
      ...entry,
      sequence: seq,
      docNumber,
      status: entry.status || 'ISSUED',
      issuedAt: entry.issuedAt || new Date().toISOString(),
    };

    const merged = mergeRegistryLists(cur.entries, [finalEntry]);
    const nextMaxSeq = merged.reduce((m, e) => Math.max(m, e.sequence || 0), 0);
    const next: LocalRegistrySnapshot = {
      nextSequence: Math.max(cur.nextSequence, nextMaxSeq + 1),
      entries: merged,
      updatedAt: new Date().toISOString(),
    };
    await writeStoreUnlocked(next);
    return { entry: finalEntry, snapshot: next };
  });
}

export async function voidOnLocalRegistry(
  docNumber: string,
  voidReason: string
): Promise<{ entry: RegistryEntry | null; snapshot: LocalRegistrySnapshot }> {
  return withStoreLock(async () => {
    const cur = await readStoreUnlocked();
    let updated: RegistryEntry | null = null;
    const entries = cur.entries.map((e) => {
      if (e.docNumber !== docNumber) return e;
      updated = {
        ...e,
        status: 'VOID',
        voidReason: voidReason.trim() || 'Voided by user',
      };
      return updated;
    });
    const next: LocalRegistrySnapshot = {
      ...cur,
      entries,
      updatedAt: new Date().toISOString(),
    };
    if (updated) {
      await writeStoreUnlocked(next);
    }
    return { entry: updated, snapshot: next };
  });
}
