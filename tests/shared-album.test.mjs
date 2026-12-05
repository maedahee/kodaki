import assert from "node:assert/strict";
import test from "node:test";
import { deletePhoto } from "../netlify/functions/photos.mjs";
import { postSticker } from "../netlify/functions/stickers.mjs";
import { guestLedgerKey, hashDeleteToken, validateLedger } from "../netlify/shared.mjs";

class MemoryStore {
  constructor(entries = {}) {
    this.entries = new Map();
    this.version = 0;
    for (const [key, value] of Object.entries(entries)) this.write(key, value);
  }

  write(key, value) {
    this.version += 1;
    this.entries.set(key, { data: structuredClone(value), etag: String(this.version) });
  }

  async getWithMetadata(key) {
    const entry = this.entries.get(key);
    return entry ? { data: structuredClone(entry.data), etag: entry.etag } : null;
  }

  async setJSON(key, value, conditions) {
    const existing = this.entries.get(key);
    if (conditions.onlyIfNew && existing) return { modified: false };
    if (conditions.onlyIfMatch && existing?.etag !== conditions.onlyIfMatch) {
      return { modified: false };
    }
    this.write(key, value);
    return { modified: true };
  }

  async get(key) {
    const entry = this.entries.get(key);
    return entry ? structuredClone(entry.data) : null;
  }

  async delete(key) {
    this.entries.delete(key);
  }
}

function request(method, body) {
  return new Request("https://kodaki.test/.netlify/functions/service", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("deleting an owned photo restores exactly one shot and preserves its tombstone", async () => {
  const eventId = "event-delete-test";
  const guestId = "guest-delete-test";
  const photoId = "photo-delete-test-0001";
  const token = "a".repeat(64);
  const ledgerKey = guestLedgerKey(eventId, guestId);
  const store = new MemoryStore({
    [ledgerKey]: {
      shotsUsed: 2,
      guestName: "Rae",
      photos: [
        { id: photoId, deleteTokenHash: hashDeleteToken(token), deletedAt: null },
        { id: "photo-delete-test-0002", deleteTokenHash: "b".repeat(64), deletedAt: null },
      ],
    },
  });
  const body = { eventId, guestId, photoId, deleteToken: token };

  const firstResponse = await deletePhoto(request("DELETE", body), store);
  const firstResult = await firstResponse.json();
  assert.equal(firstResponse.status, 200);
  assert.equal(firstResult.shotsTaken, 1);
  assert.equal(store.entries.get(ledgerKey).data.photos.length, 2);
  assert.ok(store.entries.get(ledgerKey).data.photos[0].deletedAt);

  const duplicateResponse = await deletePhoto(request("DELETE", body), store);
  const duplicateResult = await duplicateResponse.json();
  assert.equal(duplicateResult.shotsTaken, 1);
});

test("old ledgers count only active photos after the shot-restoration update", () => {
  const ledger = validateLedger({
    shotsUsed: 2,
    photos: [
      { id: "photo-active", deletedAt: null },
      { id: "photo-deleted", deletedAt: "2026-12-01T10:00:00.000Z" },
    ],
  });

  assert.equal(ledger.shotsUsed, 1);
});

test("a guest can post only one shared sticker per event-local day", async () => {
  const eventId = "event-sticker-test";
  const guestId = "guest-sticker-test";
  const store = new MemoryStore({
    [guestLedgerKey(eventId, guestId)]: {
      shotsUsed: 0,
      guestName: "Rae",
      joinedAt: "2026-12-01T10:00:00.000Z",
      photos: [],
    },
  });
  const body = {
    eventId,
    guestId,
    stickerId: "strawberry",
    eventStart: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    timeZone: "Asia/Manila",
  };

  const firstResponse = await postSticker(request("POST", body), store);
  const firstResult = await firstResponse.json();
  assert.equal(firstResponse.status, 201);
  assert.equal(firstResult.sticker.guestName, "Rae");

  const duplicateResponse = await postSticker(request("POST", body), store);
  assert.equal(duplicateResponse.status, 409);
  assert.equal(store.entries.get(guestLedgerKey(eventId, guestId)).data.stickers.length, 1);
});
