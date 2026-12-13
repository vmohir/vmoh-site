import type {
  Person,
  Item,
  Adjustment,
  Currency,
  SettlementAlgorithm,
  ItemPayer,
  SplitMode,
  Group,
  SettledTransfer,
} from "../splitApp/split.types.ts";

const SHARE_VERSION = 1;
const HASH_PREFIX = "#data=";
const REMOTE_HASH_PREFIX = "#s=";
const SHARE_API_PATH = "/api/share";

// Thrown by fetchRemoteSharePayload when the id is unknown or its TTL has
// lapsed, so callers can show a specific "link expired" message instead of a
// generic failure.
export class ShareNotFoundError extends Error {}

interface SerializedItem {
  id: string;
  name: string;
  price: number;
  currency?: Currency;
  usedBy: string[];
  paidBy: [string, ItemPayer][];
  consumedBy?: [string, number][];
  splitMode?: SplitMode;
  adjustments?: Adjustment[];
}

export interface SharePayload {
  v: number;
  people: Person[];
  items: SerializedItem[];
  adjustments: Adjustment[];
  baseCurrency: Currency;
  settlementAlgorithm: SettlementAlgorithm;
  hasMultipleCurrencies: boolean;
  hasMultiplePayers: boolean;
  // Optional for backwards compatibility with links created before exchange
  // rates existed.
  useExchangeRates?: boolean;
  exchangeRates?: Record<Currency, number>;
  // Optional for backwards compatibility with links created before groups
  // existed.
  groups?: Group[];
  // Transfers marked as paid. Optional for backwards compatibility with links
  // created before settlement tracking existed.
  settledTransfers?: SettledTransfer[];
}

export function itemsToSerialized(items: Item[]): SerializedItem[] {
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    price: item.price,
    currency: item.currency,
    usedBy: Array.from(item.usedBy),
    paidBy: Array.from(item.paidBy.entries()),
    consumedBy: Array.from(item.consumedBy.entries()),
    splitMode: item.splitMode,
    adjustments: item.adjustments,
  }));
}

export function itemsFromSerialized(items: SerializedItem[]): Item[] {
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    price: item.price,
    currency: item.currency,
    usedBy: new Set(item.usedBy),
    paidBy: new Map(item.paidBy),
    consumedBy: new Map(item.consumedBy ?? []),
    splitMode: item.splitMode ?? "amounts",
    adjustments: item.adjustments ?? [],
  }));
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function gzip(input: string): Promise<Uint8Array> {
  const encoded = new TextEncoder().encode(input);
  const stream = new Response(encoded).body!.pipeThrough(
    new CompressionStream("gzip"),
  );
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

async function gunzip(bytes: Uint8Array): Promise<string> {
  // Copy into a fresh ArrayBuffer to satisfy Response's BlobPart typing
  // regardless of whether the input view is backed by ArrayBuffer or
  // SharedArrayBuffer.
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  const stream = new Response(ab).body!.pipeThrough(
    new DecompressionStream("gzip"),
  );
  return await new Response(stream).text();
}

export async function encodeSharePayload(
  payload: SharePayload,
): Promise<string> {
  const json = JSON.stringify(payload);
  const compressed = await gzip(json);
  return bytesToBase64Url(compressed);
}

export async function decodeSharePayload(
  encoded: string,
): Promise<SharePayload> {
  const bytes = base64UrlToBytes(encoded);
  const json = await gunzip(bytes);
  const parsed = JSON.parse(json) as SharePayload;
  if (!parsed || typeof parsed !== "object" || parsed.v !== SHARE_VERSION) {
    throw new Error("Unsupported share payload");
  }
  return parsed;
}

export function buildSharePayload(input: {
  people: Person[];
  items: Item[];
  adjustments: Adjustment[];
  baseCurrency: Currency;
  settlementAlgorithm: SettlementAlgorithm;
  hasMultipleCurrencies: boolean;
  hasMultiplePayers: boolean;
  useExchangeRates: boolean;
  exchangeRates: Record<Currency, number>;
  groups: Group[];
  settledTransfers: SettledTransfer[];
}): SharePayload {
  return {
    v: SHARE_VERSION,
    people: input.people,
    items: itemsToSerialized(input.items),
    adjustments: input.adjustments,
    baseCurrency: input.baseCurrency,
    settlementAlgorithm: input.settlementAlgorithm,
    hasMultipleCurrencies: input.hasMultipleCurrencies,
    hasMultiplePayers: input.hasMultiplePayers,
    useExchangeRates: input.useExchangeRates,
    exchangeRates: input.exchangeRates,
    groups: input.groups,
    settledTransfers: input.settledTransfers,
  };
}

// Fully offline share link: the whole payload lives in the URL fragment.
// Works with no backend but produces a long link. Used as a fallback when
// the remote share backend is unreachable or not configured.
export async function buildShareUrl(payload: SharePayload): Promise<string> {
  const encoded = await encodeSharePayload(payload);
  const { origin, pathname } = window.location;
  return `${origin}${pathname}${HASH_PREFIX}${encoded}`;
}

// Uploads the payload to the share backend and returns its short id. With no
// `id` option the backend mints a new one (first share); passing the id of
// an existing share upserts it instead, which is how auto-sync keeps a
// shared link's data fresh after the initial share. Throws if the backend is
// unreachable or not configured — callers should fall back to buildShareUrl
// in that case.
export async function uploadSharePayload(
  payload: SharePayload,
  options: { id?: string; keepalive?: boolean } = {},
): Promise<string> {
  const path = options.id
    ? `${SHARE_API_PATH}?id=${encodeURIComponent(options.id)}`
    : SHARE_API_PATH;
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: options.keepalive,
  });
  if (!res.ok) {
    throw new Error(`Failed to create share link: ${res.status}`);
  }
  const data = (await res.json()) as { id: string };
  return data.id;
}

// Builds the short share link for an id already known to the remote store —
// carries only an id, so the link stays short regardless of bill size. The
// id expires after the backend's TTL (currently 30 days) unless refreshed by
// a later upload.
export function buildRemoteShareUrlForId(id: string): string {
  const { origin, pathname } = window.location;
  return `${origin}${pathname}${REMOTE_HASH_PREFIX}${id}`;
}

export async function fetchRemoteSharePayload(
  id: string,
): Promise<SharePayload> {
  const res = await fetch(`${SHARE_API_PATH}?id=${encodeURIComponent(id)}`);
  if (res.status === 404) {
    throw new ShareNotFoundError(
      "This share link has expired or no longer exists.",
    );
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch shared bill: ${res.status}`);
  }
  const parsed = (await res.json()) as SharePayload;
  if (!parsed || typeof parsed !== "object" || parsed.v !== SHARE_VERSION) {
    throw new Error("Unsupported share payload");
  }
  return parsed;
}

export type HashShare =
  { kind: "inline"; encoded: string } | { kind: "remote"; id: string };

// Reads the current location.hash and returns the share reference it
// carries, otherwise null. Synchronous so callers can decide whether to
// defer signal hydration before doing the async decode/fetch.
export function readHashShare(): HashShare | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  if (hash.startsWith(HASH_PREFIX)) {
    const encoded = hash.slice(HASH_PREFIX.length);
    return encoded ? { kind: "inline", encoded } : null;
  }
  if (hash.startsWith(REMOTE_HASH_PREFIX)) {
    const id = hash.slice(REMOTE_HASH_PREFIX.length);
    return id ? { kind: "remote", id } : null;
  }
  return null;
}

// Puts (or updates) the #s=<id> fragment in the URL bar without triggering
// navigation or a hashchange event, so the address bar visibly reflects that
// this tab is a synced session for that id.
export function setHashShare(id: string): void {
  if (typeof window === "undefined") return;
  const desired = `${REMOTE_HASH_PREFIX}${id}`;
  if (window.location.hash === desired) return;
  const { origin, pathname, search } = window.location;
  window.history.replaceState(
    null,
    "",
    `${origin}${pathname}${search}${desired}`,
  );
}

// Strip the share fragment from the URL bar without triggering navigation.
export function clearHashShare(): void {
  if (typeof window === "undefined") return;
  const hash = window.location.hash;
  if (!hash.startsWith(HASH_PREFIX) && !hash.startsWith(REMOTE_HASH_PREFIX)) {
    return;
  }
  const { origin, pathname, search } = window.location;
  window.history.replaceState(null, "", `${origin}${pathname}${search}`);
}
