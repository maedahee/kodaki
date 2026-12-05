import {
  getAlbumStore,
  guestLedgerKey,
  imageKey,
  isIdentifier,
  jsonResponse,
  optionsResponse,
  validateLedger,
  binaryResponse,
} from "../shared.mjs";

export default async function handler(request) {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "GET") {
    return jsonResponse(request, { error: "This photo service does not support that method." }, 405);
  }

  try {
    const url = new URL(request.url);
    const eventId = url.searchParams.get("eventId");
    const guestId = url.searchParams.get("guestId");
    const photoId = url.searchParams.get("photoId");
    if (![eventId, guestId, photoId].every(isIdentifier)) {
      return jsonResponse(request, { error: "The photo details are invalid." }, 400);
    }

    const store = getAlbumStore();
    const ledger = validateLedger(await store.get(guestLedgerKey(eventId, guestId), {
      type: "json",
      consistency: "strong",
    }));
    const photo = ledger.photos.find((saved) => saved.id === photoId && !saved.deletedAt);
    if (!photo) return jsonResponse(request, { error: "That photo is no longer available." }, 404);

    const image = await store.get(imageKey(eventId, photoId), { type: "arrayBuffer" });
    if (!image) return jsonResponse(request, { error: "That photo is no longer available." }, 404);
    return binaryResponse(request, image, "image/jpeg");
  } catch (error) {
    console.error("The shared album could not load a photo.", error);
    return jsonResponse(request, {
      error: "The photo could not be loaded right now. Please try again.",
    }, 500);
  }
}
