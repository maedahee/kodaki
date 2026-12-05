import { randomUUID } from "node:crypto";
import {
  getAlbumStore,
  guestLedgerKey,
  isIdentifier,
  jsonResponse,
  optionsResponse,
  STICKER_OPTIONS,
  updateGuestLedger,
  validateLedger,
} from "../shared.mjs";

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidDay(value) {
  if (typeof value !== "string" || !DAY_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function dateInTimeZone(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function readJson(request) {
  try {
    return { body: await request.json() };
  } catch (error) {
    console.error("Could not read the postcard sticker request.", error);
    return { error: "The sticker details were not valid." };
  }
}

async function listStickers(request, url, store) {
  const eventId = url.searchParams.get("eventId");
  if (!isIdentifier(eventId)) {
    return jsonResponse(request, { error: "The event details are invalid." }, 400);
  }

  const stickers = [];
  const prefix = `events/${eventId}/guests/`;
  for await (const page of store.list({ prefix, paginate: true })) {
    for (const blob of page.blobs) {
      const guestId = blob.key.slice(prefix.length);
      if (!isIdentifier(guestId)) continue;
      const value = await store.get(blob.key, { type: "json", consistency: "strong" });
      if (value === null) continue;
      const ledger = validateLedger(value);
      for (const sticker of ledger.stickers || []) {
        stickers.push({
          id: sticker.id,
          guestId,
          guestName: sticker.guestName || ledger.guestName || "Guest",
          stickerId: sticker.stickerId,
          day: sticker.day,
          createdAt: sticker.createdAt,
        });
      }
    }
  }

  stickers.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  return jsonResponse(request, { stickers });
}

export async function postSticker(request, store) {
  const parsed = await readJson(request);
  if (parsed.error) return jsonResponse(request, { error: parsed.error }, 400);

  const body = parsed.body;
  const eventId = body && body.eventId;
  const guestId = body && body.guestId;
  const stickerId = body && body.stickerId;
  const timeZone = body && body.timeZone;
  const eventStart = new Date(body && body.eventStart);
  if (
    !isIdentifier(eventId) ||
    !isIdentifier(guestId) ||
    !STICKER_OPTIONS.some((option) => option.id === stickerId) ||
    typeof timeZone !== "string" ||
    !Number.isFinite(eventStart.getTime())
  ) {
    return jsonResponse(request, { error: "The sticker details are incomplete or invalid." }, 400);
  }

  if (eventStart.getTime() <= Date.now()) {
    return jsonResponse(request, { error: "The gathering has started; your stickers are already part of the celebration." }, 409);
  }

  let day;
  try {
    day = dateInTimeZone(new Date(), timeZone);
  } catch (error) {
    return jsonResponse(request, { error: "The event time zone is invalid." }, 400);
  }
  if (!isValidDay(day)) {
    return jsonResponse(request, { error: "The event date could not be determined." }, 400);
  }

  const key = guestLedgerKey(eventId, guestId);
  const sticker = {
    id: randomUUID(),
    stickerId,
    day,
    createdAt: new Date().toISOString(),
  };
  const result = await updateGuestLedger(store, key, (ledger) => {
    if (!ledger.guestName) return { result: "not-registered", next: null };
    const stickers = Array.isArray(ledger.stickers) ? ledger.stickers : [];
    if (stickers.some((saved) => saved.day === day)) {
      return { result: "already-posted", next: null };
    }
    return {
      result: "posted",
      next: {
        ...ledger,
        stickers: [...stickers, { ...sticker, guestName: ledger.guestName }],
      },
    };
  });

  if (result.result === "not-registered") {
    return jsonResponse(request, { error: "Join the gathering before leaving a sticker." }, 403);
  }
  if (result.result === "already-posted") {
    return jsonResponse(request, { error: "You've already left today's sticker. Come back tomorrow!" }, 409);
  }

  return jsonResponse(request, {
    sticker: { ...sticker, guestId, guestName: result.ledger.guestName },
  }, 201);
}

export default async function handler(request) {
  if (request.method === "OPTIONS") return optionsResponse(request);
  try {
    const store = getAlbumStore();
    const url = new URL(request.url);
    if (request.method === "GET") return await listStickers(request, url, store);
    if (request.method === "POST") return await postSticker(request, store);
    return jsonResponse(request, { error: "This sticker service does not support that method." }, 405);
  } catch (error) {
    console.error("The shared postcard sticker service failed.", error);
    return jsonResponse(request, {
      error: "The sticker wall is unavailable right now. Please try again.",
    }, 500);
  }
}
