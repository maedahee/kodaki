import {
  getAlbumStore,
  guestLedgerKey,
  hashDeleteToken,
  imageKey,
  isIdentifier,
  jsonResponse,
  MAX_IMAGE_BYTES,
  MAX_SHOTS,
  optionsResponse,
  publicPhoto,
  tokensMatch,
  updateGuestLedger,
  validateLedger,
} from "../shared.mjs";

const MAX_REQUEST_BYTES = 5_700_000;

function validDeleteToken(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function validPhotoId(value) {
  return isIdentifier(value) && value.length >= 16;
}

async function readJson(request) {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return { error: "That photo is too large. Try taking it again." };
  }
  try {
    return { body: await request.json() };
  } catch (error) {
    console.error("Could not read the shared album request body.", error);
    return { error: "The photo request was not valid." };
  }
}

async function listPhotos(request, url, store) {
  const eventId = url.searchParams.get("eventId");
  const viewerId = url.searchParams.get("guestId");
  if (!isIdentifier(eventId) || (viewerId && !isIdentifier(viewerId))) {
    return jsonResponse(request, { error: "The event or guest details are invalid." }, 400);
  }

  const photos = [];
  const prefix = `events/${eventId}/guests/`;
  for await (const page of store.list({ prefix, paginate: true })) {
    for (const blob of page.blobs) {
      const value = await store.get(blob.key, { type: "json", consistency: "strong" });
      if (value === null) continue;
      const ledger = validateLedger(value);
      for (const photo of ledger.photos) {
        if (!photo.deletedAt) photos.push(publicPhoto(photo));
      }
    }
  }

  photos.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  let shotsTaken = 0;
  if (viewerId) {
    const value = await store.get(guestLedgerKey(eventId, viewerId), {
      type: "json",
      consistency: "strong",
    });
    shotsTaken = validateLedger(value).shotsUsed;
  }

  return jsonResponse(request, { photos, shotsTaken });
}

async function savePhoto(request, store) {
  const parsed = await readJson(request);
  if (parsed.error) return jsonResponse(request, { error: parsed.error }, 400);
  const body = parsed.body;
  const eventId = body && body.eventId;
  const guestId = body && body.guestId;
  const guestName = typeof (body && body.guestName) === "string" ? body.guestName.trim() : "";
  const photoId = body && body.photoId;
  const deleteToken = body && body.deleteToken;
  const image = body && body.image;

  if (
    !isIdentifier(eventId) ||
    !isIdentifier(guestId) ||
    !validPhotoId(photoId) ||
    !validDeleteToken(deleteToken) ||
    !guestName ||
    guestName.length > 60 ||
    typeof image !== "string"
  ) {
    return jsonResponse(request, { error: "The photo details are incomplete or invalid." }, 400);
  }

  const imageMatch = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
  if (!imageMatch) {
    return jsonResponse(request, { error: "Kodaki only accepts photos captured by its camera." }, 400);
  }
  const imageBytes = Buffer.from(imageMatch[1], "base64");
  if (
    imageBytes.length === 0 ||
    imageBytes.length > MAX_IMAGE_BYTES ||
    imageBytes[0] !== 0xff ||
    imageBytes[1] !== 0xd8 ||
    imageBytes[2] !== 0xff
  ) {
    return jsonResponse(request, { error: "That photo is too large or could not be read." }, 413);
  }

  const ledgerKey = guestLedgerKey(eventId, guestId);
  const tokenHash = hashDeleteToken(deleteToken);
  const currentValue = await store.get(ledgerKey, { type: "json", consistency: "strong" });
  const currentLedger = validateLedger(currentValue);
  const existingPhoto = currentLedger.photos.find((photo) => photo.id === photoId);
  if (existingPhoto) {
    if (!tokensMatch(existingPhoto.deleteTokenHash, deleteToken) || existingPhoto.deletedAt) {
      return jsonResponse(request, { error: "That photo request has already been used." }, 409);
    }
    return jsonResponse(request, {
      photo: publicPhoto(existingPhoto),
      shotsTaken: currentLedger.shotsUsed,
      deleteToken,
    });
  }

  const key = imageKey(eventId, photoId);
  const imageWrite = await store.set(key, imageBytes, {
    onlyIfNew: true,
    metadata: { eventId, photoId, guestId },
  });
  if (!imageWrite.modified) {
    return jsonResponse(request, { error: "That photo request has already been used." }, 409);
  }

  const photo = {
    id: photoId,
    guestId,
    guestName,
    createdAt: new Date().toISOString(),
    deleteTokenHash: tokenHash,
    deletedAt: null,
  };

  let result;
  try {
    result = await updateGuestLedger(store, ledgerKey, (ledger) => {
      const duplicate = ledger.photos.find((saved) => saved.id === photoId);
      if (duplicate) {
        return { result: "duplicate", next: null };
      }
      if (ledger.shotsUsed >= MAX_SHOTS) {
        return { result: "limit", next: null };
      }
      return {
        result: "saved",
        next: {
          ...ledger,
          shotsUsed: ledger.shotsUsed + 1,
          photos: [...ledger.photos, photo],
        },
      };
    });
  } catch (error) {
    try {
      const recovered = validateLedger(await store.get(ledgerKey, {
        type: "json",
        consistency: "strong",
      }));
      if (!recovered.photos.some((saved) => saved.id === photoId)) {
        await store.delete(key);
      }
    } catch (cleanupError) {
      console.error("Could not confirm or clean up an interrupted photo save.", cleanupError);
    }
    throw error;
  }

  if (result.result === "limit") {
    await store.delete(key);
    return jsonResponse(request, { error: "You have used all 10 camera shots for this event." }, 409);
  }
  if (result.result === "duplicate") {
    const duplicate = result.ledger.photos.find((saved) => saved.id === photoId);
    if (duplicate && tokensMatch(duplicate.deleteTokenHash, deleteToken) && !duplicate.deletedAt) {
      return jsonResponse(request, {
        photo: publicPhoto(duplicate),
        shotsTaken: result.ledger.shotsUsed,
        deleteToken,
      });
    }
    await store.delete(key);
    return jsonResponse(request, { error: "That photo request has already been used." }, 409);
  }

  return jsonResponse(request, {
    photo: publicPhoto(photo),
    shotsTaken: result.ledger.shotsUsed,
    deleteToken,
  }, 201);
}

export async function deletePhoto(request, store) {
  const parsed = await readJson(request);
  if (parsed.error) return jsonResponse(request, { error: parsed.error }, 400);
  const body = parsed.body;
  const eventId = body && body.eventId;
  const guestId = body && body.guestId;
  const photoId = body && body.photoId;
  const deleteToken = body && body.deleteToken;

  if (
    !isIdentifier(eventId) ||
    !isIdentifier(guestId) ||
    !validPhotoId(photoId) ||
    !validDeleteToken(deleteToken)
  ) {
    return jsonResponse(request, { error: "The photo deletion details are invalid." }, 400);
  }

  const key = guestLedgerKey(eventId, guestId);
  const result = await updateGuestLedger(store, key, (ledger) => {
    const photo = ledger.photos.find((saved) => saved.id === photoId);
    if (!photo || !tokensMatch(photo.deleteTokenHash, deleteToken)) {
      return { result: "missing", next: null };
    }
    if (photo.deletedAt) return { result: "deleted", next: null };
    const now = new Date().toISOString();
    return {
      result: "deleted",
      next: {
        ...ledger,
        shotsUsed: Math.max(0, ledger.shotsUsed - 1),
        photos: ledger.photos.map((saved) =>
          saved.id === photoId ? { ...saved, deletedAt: now } : saved,
        ),
      },
    };
  });

  if (result.result === "missing") {
    return jsonResponse(request, { error: "That photo could not be found or you cannot delete it." }, 404);
  }

  try {
    await store.delete(imageKey(eventId, photoId));
    return jsonResponse(request, {
      deleted: true,
      shotsTaken: result.ledger.shotsUsed,
    });
  } catch (error) {
    console.error("The photo is hidden, but its stored image could not be cleaned up.", error);
    return jsonResponse(request, {
      deleted: true,
      shotsTaken: result.ledger.shotsUsed,
      cleanupPending: true,
      message: "The photo was removed from the album, but storage cleanup is pending.",
    });
  }
}

export default async function handler(request) {
  if (request.method === "OPTIONS") return optionsResponse(request);
  try {
    const store = getAlbumStore();
    const url = new URL(request.url);
    if (request.method === "GET") return await listPhotos(request, url, store);
    if (request.method === "POST") return await savePhoto(request, store);
    if (request.method === "DELETE") return await deletePhoto(request, store);
    return jsonResponse(request, { error: "This photo service does not support that method." }, 405);
  } catch (error) {
    console.error("The shared album photo service failed.", error);
    return jsonResponse(request, {
      error: "The shared photo service is unavailable right now. Please try again.",
    }, 500);
  }
}
