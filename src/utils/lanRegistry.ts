import type { RegistryEntry } from '../types/procurement';
import type { LocalRegistrySnapshot } from '../server/localRegistryStore';

function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (trimmed) return trimmed;
  if (typeof window !== 'undefined' && window.location?.origin && window.location.protocol !== 'file:') {
    return window.location.origin;
  }
  return 'http://localhost:3000';
}

async function parseJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `LAN registry request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = String(data.error);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function fetchLanRegistry(serverUrl: string): Promise<LocalRegistrySnapshot> {
  const base = normalizeBaseUrl(serverUrl);
  const res = await fetch(`${base}/api/local-registry`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  return parseJson<LocalRegistrySnapshot>(res);
}

export async function syncLanRegistry(
  serverUrl: string,
  entries: RegistryEntry[],
  minNextSequence?: number
): Promise<LocalRegistrySnapshot> {
  const base = normalizeBaseUrl(serverUrl);
  const res = await fetch(`${base}/api/local-registry/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ entries, minNextSequence }),
  });
  return parseJson<LocalRegistrySnapshot>(res);
}

export async function issueOnLanRegistry(
  serverUrl: string,
  entry: RegistryEntry
): Promise<{ entry: RegistryEntry; snapshot: LocalRegistrySnapshot }> {
  const base = normalizeBaseUrl(serverUrl);
  const res = await fetch(`${base}/api/local-registry/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ entry }),
  });
  return parseJson<{ entry: RegistryEntry; snapshot: LocalRegistrySnapshot }>(res);
}

export async function voidOnLanRegistry(
  serverUrl: string,
  docNumber: string,
  voidReason: string
): Promise<{ entry: RegistryEntry | null; snapshot: LocalRegistrySnapshot }> {
  const base = normalizeBaseUrl(serverUrl);
  const res = await fetch(`${base}/api/local-registry/void`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ docNumber, voidReason }),
  });
  return parseJson<{ entry: RegistryEntry | null; snapshot: LocalRegistrySnapshot }>(res);
}
