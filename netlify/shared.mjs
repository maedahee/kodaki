import { getStore } from "@netlify/blobs";
import { createHash, timingSafeEqual } from "node:crypto";

export const MAX_SHOTS = 10;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_PROFILE_IMAGE_BYTES = 512 * 1024;
export const STICKER_OPTIONS = Object.freeze([
  { id: "strawberry", emoji: "🍓", message: "Can't wait to see you!" },
  { id: "orange", emoji: "🍊", message: "Counting down the days!" },
  { id: "sunshine", emoji: "☀️", message: "Sending a little sunshine" },
  { id: "peach", emoji: "🍑", message: "So excited for this!" },
  { id: "flower", emoji: "🌷", message: "Saving a seat for you" },
  { id: "hug", emoji: "🧸", message: "Can't wait to make memories" },
  { id: "smile", emoji: "🥹", message: "Already smiling" },
  { id: "letter", emoji: "💌", message: "A happy little hello" },
]);
const STORE_NAME = "kodaki-shared-albums";
const identifierPattern = /^[A-Za-z0-9_-]{1,80}$/;
const allowedOrigins = new Set([
  "https://kodaki-preview-cfb0e1dc.netlify.app",
  "https://maedahee.github.io",
]);

export function isIdentifier(value) {
  return typeof value === "string" && identifierPattern.test(value);
}

export function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (allowedOrigins.has(origin)) return true;
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  } catch {
    return false;
  }
}

function responseHeaders(request, contentType) {
  const headers = new Headers({
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  const origin = request.headers.get("origin");
  if (isAllowedOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
  }
  return headers;
}

export function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: responseHeaders(request, "application/json; charset=utf-8"),
  });
}

export function optionsResponse(request) {
  return new Response(null, {
    status: 204,
    headers: responseHeaders(request, "text/plain; charset=utf-8"),
  });
}

export function binaryResponse(request, data, contentType) {
  const headers = responseHeaders(request, contentType);
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(data, { headers });
}

export function getAlbumStore() {
  return getStore(STORE_NAME, { consistency: "strong" });
}

export function guestLedgerKey(eventId, guestId) {
  return `events/${eventId}/guests/${guestId}`;
}

export function imageKey(eventId, photoId) {
  return `events/${eventId}/images/${photoId}`;
}

export function profileImageKey(eventId, guestId) {
  return `events/${eventId}/profiles/${guestId}`;
}

export function validateLedger(value) {
  if (value === null) return { shotsUsed: 0, photos: [] };
  if (
    !value ||
    !Number.isInteger(value.shotsUsed) ||
    value.shotsUsed < 0 ||
    value.shotsUsed > MAX_SHOTS ||
    !Array.isArray(value.photos) ||
    !value.photos.every((photo) =>
      photo &&
      typeof photo.id === "string" &&
      (photo.deletedAt === undefined || photo.deletedAt === null || typeof photo.deletedAt === "string"),
    )
  ) {
    throw new Error("The shared album shot ledger is invalid.");
  }
  const activePhotos = value.photos.filter((photo) => photo && !photo.deletedAt);
  if (activePhotos.length > value.shotsUsed || activePhotos.length > MAX_SHOTS) {
    throw new Error("The shared album shot ledger is invalid.");
  }
  const stickers = value.stickers === undefined ? [] : value.stickers;
  if (
    !Array.isArray(stickers) ||
    !stickers.every((sticker) =>
      sticker &&
      isIdentifier(sticker.id) &&
      STICKER_OPTIONS.some((option) => option.id === sticker.stickerId) &&
      typeof sticker.day === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(sticker.day) &&
      typeof sticker.createdAt === "string" &&
      typeof sticker.guestName === "string",
    )
  ) {
    throw new Error("The shared album sticker list is invalid.");
  }
  return activePhotos.length === value.shotsUsed
    ? value
    : { ...value, shotsUsed: activePhotos.length };
}

export async function updateGuestLedger(store, key, update) {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const existing = await store.getWithMetadata(key, {
      type: "json",
      consistency: "strong",
    });
    const ledger = validateLedger(existing ? existing.data : null);
    const outcome = update(ledger);
    if (!outcome.next) return { ledger, result: outcome.result, updated: false };

    const conditions = existing
      ? { onlyIfMatch: existing.etag }
      : { onlyIfNew: true };
    if (existing && !existing.etag) {
      throw new Error("The shared album shot ledger is missing its version.");
    }

    const write = await store.setJSON(key, outcome.next, conditions);
    if (write.modified) {
      return { ledger: outcome.next, result: outcome.result, updated: true };
    }
  }
  throw new Error("The shared album is busy. Please try again.");
}

export function hashDeleteToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function tokensMatch(expectedHash, token) {
  if (typeof expectedHash !== "string" || !/^[a-f0-9]{64}$/.test(expectedHash)) return false;
  const expected = Buffer.from(expectedHash, "hex");
  const supplied = Buffer.from(hashDeleteToken(token), "hex");
  return timingSafeEqual(expected, supplied);
}

export function publicPhoto(photo) {
  return {
    id: photo.id,
    guestId: photo.guestId,
    guestName: photo.guestName,
    createdAt: photo.createdAt,
  };
}

export function publicGuest(guestId, ledger) {
  const firstPhoto = ledger.photos.find((photo) => photo.guestName);
  const joinedAt = ledger.joinedAt || firstPhoto?.createdAt || "";
  return {
    id: guestId,
    name: ledger.guestName || firstPhoto?.guestName || "Guest",
    joinedAt,
    hasProfilePhoto: ledger.hasProfilePhoto === true,
  };
}
