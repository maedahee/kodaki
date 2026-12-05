import {
  getAlbumStore,
  guestLedgerKey,
  isIdentifier,
  jsonResponse,
  MAX_PROFILE_IMAGE_BYTES,
  optionsResponse,
  profileImageKey,
  publicGuest,
  updateGuestLedger,
  validateLedger,
} from "../shared.mjs";

const MAX_REQUEST_BYTES = 900_000;

async function readJson(request) {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return { error: "That profile photo is too large. Please take it again." };
  }
  try {
    return { body: await request.json() };
  } catch (error) {
    console.error("Could not read the guest registration request.", error);
    return { error: "The guest details were not valid." };
  }
}

async function listGuests(request, url, store) {
  const eventId = url.searchParams.get("eventId");
  if (!isIdentifier(eventId)) {
    return jsonResponse(request, { error: "The event details are invalid." }, 400);
  }

  const guests = [];
  const prefix = `events/${eventId}/guests/`;
  for await (const page of store.list({ prefix, paginate: true })) {
    for (const blob of page.blobs) {
      const guestId = blob.key.slice(prefix.length);
      if (!isIdentifier(guestId)) continue;
      const value = await store.get(blob.key, { type: "json", consistency: "strong" });
      if (value === null) continue;
      const ledger = validateLedger(value);
      if (!ledger.joinedAt && !ledger.guestName && ledger.photos.length === 0) continue;
      guests.push(publicGuest(guestId, ledger));
    }
  }

  guests.sort((left, right) => right.joinedAt.localeCompare(left.joinedAt));
  return jsonResponse(request, { guests });
}

async function registerGuest(request, store) {
  const parsed = await readJson(request);
  if (parsed.error) return jsonResponse(request, { error: parsed.error }, 400);

  const body = parsed.body;
  const eventId = body && body.eventId;
  const guestId = body && body.guestId;
  const guestName = typeof (body && body.guestName) === "string" ? body.guestName.trim() : "";
  const profilePhoto = body && body.profilePhoto;
  if (
    !isIdentifier(eventId) ||
    !isIdentifier(guestId) ||
    !guestName ||
    guestName.length > 60 ||
    typeof profilePhoto !== "string"
  ) {
    return jsonResponse(request, { error: "The guest details are incomplete or invalid." }, 400);
  }

  let photoBytes = null;
  if (profilePhoto) {
    const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(profilePhoto);
    if (!match) {
      return jsonResponse(request, { error: "Profile photos must be captured with Kodaki's camera." }, 400);
    }
    photoBytes = Buffer.from(match[1], "base64");
    if (
      photoBytes.length === 0 ||
      photoBytes.length > MAX_PROFILE_IMAGE_BYTES ||
      photoBytes[0] !== 0xff ||
      photoBytes[1] !== 0xd8 ||
      photoBytes[2] !== 0xff
    ) {
      return jsonResponse(request, { error: "That profile photo is too large or could not be read." }, 413);
    }
  }

  const key = guestLedgerKey(eventId, guestId);
  const profileKey = profileImageKey(eventId, guestId);
  if (photoBytes) {
    await store.set(profileKey, photoBytes, { metadata: { eventId, guestId, type: "profile" } });
  }

  const now = new Date().toISOString();
  const result = await updateGuestLedger(store, key, (ledger) => ({
    result: ledger.joinedAt ? "updated" : "joined",
    next: {
      ...ledger,
      guestName,
      joinedAt: ledger.joinedAt || now,
      updatedAt: now,
      hasProfilePhoto: Boolean(photoBytes),
      photos: ledger.photos.map((photo) => ({ ...photo, guestName })),
    },
  }));
  const guest = publicGuest(guestId, result.ledger);

  if (!photoBytes) {
    try {
      await store.delete(profileKey);
    } catch (error) {
      console.error("Could not remove the previous guest profile photo.", error);
      return jsonResponse(request, {
        guest,
        created: result.result === "joined",
        cleanupPending: true,
        message: "Your guest details were saved, but old profile-photo cleanup is pending.",
      });
    }
  }

  return jsonResponse(request, {
    guest,
    created: result.result === "joined",
  }, result.result === "joined" ? 201 : 200);
}

export default async function handler(request) {
  if (request.method === "OPTIONS") return optionsResponse(request);
  try {
    const store = getAlbumStore();
    const url = new URL(request.url);
    if (request.method === "GET") return await listGuests(request, url, store);
    if (request.method === "POST") return await registerGuest(request, store);
    return jsonResponse(request, { error: "This guest service does not support that method." }, 405);
  } catch (error) {
    console.error("The shared guest service failed.", error);
    return jsonResponse(request, {
      error: "The guest list is unavailable right now. Please try again.",
    }, 500);
  }
}
