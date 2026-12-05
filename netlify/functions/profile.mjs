import {
  binaryResponse,
  getAlbumStore,
  guestLedgerKey,
  isIdentifier,
  jsonResponse,
  optionsResponse,
  profileImageKey,
  validateLedger,
} from "../shared.mjs";

export default async function handler(request) {
  if (request.method === "OPTIONS") return optionsResponse(request);
  if (request.method !== "GET") {
    return jsonResponse(request, { error: "This profile service does not support that method." }, 405);
  }

  try {
    const url = new URL(request.url);
    const eventId = url.searchParams.get("eventId");
    const guestId = url.searchParams.get("guestId");
    if (![eventId, guestId].every(isIdentifier)) {
      return jsonResponse(request, { error: "The profile details are invalid." }, 400);
    }

    const store = getAlbumStore();
    const ledger = validateLedger(await store.get(guestLedgerKey(eventId, guestId), {
      type: "json",
      consistency: "strong",
    }));
    if (!ledger.hasProfilePhoto) {
      return jsonResponse(request, { error: "That profile photo is not available." }, 404);
    }

    const photo = await store.get(profileImageKey(eventId, guestId), { type: "arrayBuffer" });
    if (!photo) return jsonResponse(request, { error: "That profile photo is not available." }, 404);
    return binaryResponse(request, photo, "image/jpeg");
  } catch (error) {
    console.error("The shared guest profile photo could not be loaded.", error);
    return jsonResponse(request, {
      error: "The profile photo could not be loaded right now. Please try again.",
    }, 500);
  }
}
