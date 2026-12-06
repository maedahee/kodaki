const MAX_SHOTS = 10;
const EVENT_STORAGE_KEY = "kodaki-event";
const NETLIFY_API_ORIGIN = "https://kodaki-preview-cfb0e1dc.netlify.app";
const MAX_CAPTURE_DIMENSION = 1600;
const DEFAULT_COVER_SCENE = "picnic";
const DEFAULT_COVER_CAPTION = "the long way around";
const COVER_SCENES = new Set(["picnic", "garden", "golden-hour", "moonlit", "citrus"]);
const STICKER_CHOICES = [
  { id: "strawberry", emoji: "🍓", message: "Can't wait to see you!" },
  { id: "orange", emoji: "🍊", message: "Counting down the days!" },
  { id: "sunshine", emoji: "☀️", message: "Sending a little sunshine" },
  { id: "peach", emoji: "🍑", message: "So excited for this!" },
  { id: "flower", emoji: "🌷", message: "Saving a seat for you" },
  { id: "hug", emoji: "🧸", message: "Can't wait to make memories" },
  { id: "smile", emoji: "🥹", message: "Already smiling" },
  { id: "letter", emoji: "💌", message: "A happy little hello" },
];
const today = new Date();
const todayISO = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
const defaultEvent = {
  id: createId(),
  title: "A Sunday worth keeping.",
  host: "Mina Chen",
  date: todayISO,
  time: "00:00",
  startAt: new Date(`${todayISO}T00:00:00`).toISOString(),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  coverScene: DEFAULT_COVER_SCENE,
  coverCaption: DEFAULT_COVER_CAPTION,
};

const toast = document.querySelector("#toast");
const joinNotification = document.querySelector("#join-notification");
const gallery = document.querySelector("#gallery");
const cameraDialog = document.querySelector("#camera-dialog");
const cameraVideo = document.querySelector("#camera-video");
const cameraView = document.querySelector("#camera-view");
const cameraPlaceholder = document.querySelector("#camera-placeholder");
const captureButton = document.querySelector("#capture-photo");
const cameraSwitchButton = document.querySelector("#switch-camera");
const profileCameraDialog = document.querySelector("#profile-camera-dialog");
const profileVideo = document.querySelector("#profile-video");
const profileCameraView = document.querySelector("#profile-camera-view");
const profileCaptureButton = document.querySelector("#capture-profile-photo");
const onboardingScreen = document.querySelector("#onboarding-screen");
const profileBackButton = document.querySelector("#profile-back");
const collageDialog = document.querySelector("#collage-dialog");
const inviteDialog = document.querySelector("#invite-dialog");
let toastTimer;
let joinNotificationTimer;
let joinNotificationHideTimer;
let introTimer;
let cameraStream = null;
let cameraFacingMode = "environment";
let profileCameraStream = null;
let eventConfig = loadEventConfig();
let shotsTaken = 0;
let rollFinished = false;
let selectedPhotos = new Set();
let messages = [];
let currentGuest = getCurrentGuest();
let currentGuestId = getCurrentGuestId();
let currentProfileRole = getCurrentProfileRole();
let currentProfilePhoto = getCurrentProfilePhoto();
let deleteTokens = new Map();
let galleryRevision = 0;
let photoRefreshInFlight = false;
let photoStorageErrorShown = false;
let eventGuests = [];
let knownGuestIds = new Set();
let eventGuestsInitialized = false;
let guestRefreshInFlight = false;
let guestRegistrationInFlight = false;
let guestRegistrationComplete = false;
let guestRegistrationErrorShown = false;
let guestListErrorShown = false;
let eventStickers = [];
let stickerRefreshEventId = "";
let stickerRefreshInFlight = false;
let stickerPostInFlight = false;
let stickerErrorShown = false;
let pendingProfileRole = "guest";
let pendingProfilePhoto = null;
let skipProfilePhoto = false;

function createId() {
  return window.crypto && typeof window.crypto.randomUUID === "function"
    ? window.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeCoverScene(scene) {
  return COVER_SCENES.has(scene) ? scene : DEFAULT_COVER_SCENE;
}

function normalizeCoverCaption(caption) {
  const value = typeof caption === "string" ? caption.trim().slice(0, 40) : "";
  return value || DEFAULT_COVER_CAPTION;
}

function createDeleteToken() {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function getPhotoServiceOrigin() {
  const hostname = window.location.hostname.toLowerCase();
  if (
    hostname.endsWith(".netlify.app") ||
    hostname === "localhost" ||
    hostname === "127.0.0.1"
  ) {
    return window.location.origin;
  }
  return NETLIFY_API_ORIGIN;
}

function photoServiceUrl(functionName, params = {}) {
  const url = new URL(`/.netlify/functions/${functionName}`, getPhotoServiceOrigin());
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }
  return url;
}

async function getPhotoServiceError(response, fallback) {
  try {
    const result = await response.json();
    if (result && typeof result.error === "string") return result.error;
  } catch (error) {
    console.error("Could not read the shared photo service response.", error);
  }
  return fallback;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2800);
}

function showJoinNotification(guests) {
  const names = guests.map((guest) => guest.name).filter(Boolean);
  if (names.length === 0) return;
  const message = names.length === 1
    ? `${names[0]} just joined the gathering.`
    : `${names.length} people just joined the gathering.`;

  clearTimeout(joinNotificationTimer);
  clearTimeout(joinNotificationHideTimer);
  joinNotification.textContent = message;
  joinNotification.hidden = false;
  joinNotification.classList.add("is-visible");
  joinNotificationTimer = window.setTimeout(() => {
    joinNotification.classList.remove("is-visible");
    joinNotificationHideTimer = window.setTimeout(() => {
      joinNotification.hidden = true;
    }, 220);
  }, 4200);
}

function renderGuestStack(guests) {
  const stack = document.querySelector(".guest-stack");
  const colors = ["guest-a", "guest-b", "guest-c"];
  stack.replaceChildren();
  stack.setAttribute("aria-label", `${guests.length} ${guests.length === 1 ? "guest has" : "guests have"} joined`);

  for (const [index, guest] of guests.slice(0, 3).entries()) {
    const avatar = document.createElement("span");
    avatar.className = `guest-avatar ${colors[index]}`;
    avatar.title = guest.name;
    avatar.setAttribute("role", "listitem");
    avatar.setAttribute("aria-label", guest.name);
    avatar.textContent = guest.name.trim().charAt(0).toUpperCase() || "?";
    if (guest.hasProfilePhoto) {
      const image = document.createElement("img");
      image.src = photoServiceUrl("profile", {
        eventId: eventConfig.id,
        guestId: guest.id,
      }).toString();
      image.alt = "";
      image.addEventListener("error", () => image.remove(), { once: true });
      avatar.append(image);
    }
    stack.append(avatar);
  }

  const extraGuests = guests.length - 3;
  if (extraGuests > 0) {
    const more = document.createElement("span");
    more.className = "guest-more";
    more.textContent = `+${extraGuests}`;
    more.setAttribute("role", "listitem");
    more.setAttribute("aria-label", `${extraGuests} more ${extraGuests === 1 ? "guest" : "guests"}`);
    stack.append(more);
  }

  document.querySelector("#guest-count").textContent = guests.length
    ? `${guests.length} here`
    : currentGuest ? "You're here" : "Come on in";
}

function resetEventGuestList() {
  eventGuests = [];
  knownGuestIds.clear();
  eventGuestsInitialized = false;
  guestRegistrationComplete = false;
  guestRegistrationErrorShown = false;
  guestListErrorShown = false;
  clearTimeout(joinNotificationTimer);
  clearTimeout(joinNotificationHideTimer);
  joinNotification.classList.remove("is-visible");
  joinNotification.hidden = true;
  renderGuestStack(eventGuests);
}

function showOnboardingStage(stageId) {
  onboardingScreen.hidden = false;
  document.body.classList.add("onboarding-open");
  document.querySelectorAll(".onboarding-stage").forEach((stage) => {
    stage.hidden = stage.id !== stageId;
  });
}

function hasDirectInvitation() {
  const params = new URLSearchParams(window.location.search);
  const eventId = params.get("eventId");
  const date = params.get("eventDate");
  const time = params.get("eventTime");
  const start = params.get("eventStart");
  return Boolean(
    eventId &&
    date &&
    time &&
    !Number.isNaN(new Date(start || `${date}T${time}:00`).getTime()),
  );
}

function beginOnboarding() {
  if (currentGuest) {
    onboardingScreen.hidden = true;
    document.body.classList.remove("onboarding-open");
    return;
  }
  if (hasDirectInvitation()) {
    showProfileStage("guest");
    return;
  }
  showOnboardingStage("intro-stage");
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    introTimer = window.setTimeout(() => showOnboardingStage("welcome-stage"), 80);
  } else {
    introTimer = window.setTimeout(() => showOnboardingStage("welcome-stage"), 2500);
  }
}

function getProfileStorageKey() {
  return `kodaki-profile-${eventConfig.id}`;
}

function getProfileRoleStorageKey() {
  return `kodaki-profile-role-${eventConfig.id}`;
}

function getCurrentProfilePhoto() {
  try {
    return sessionStorage.getItem(getProfileStorageKey()) || "";
  } catch (error) {
    console.error("Could not read the saved profile photo.", error);
    return "";
  }
}

function getCurrentProfileRole() {
  try {
    return sessionStorage.getItem(getProfileRoleStorageKey()) || "guest";
  } catch (error) {
    console.error("Could not read the saved profile role.", error);
    return "guest";
  }
}

function updateProfilePreview() {
  const preview = document.querySelector("#profile-preview");
  const name = document.querySelector("#profile-name").value.trim();
  preview.textContent = pendingProfilePhoto ? "" : name.charAt(0).toUpperCase() || "?";
  preview.style.backgroundImage = pendingProfilePhoto ? `url("${pendingProfilePhoto}")` : "";
  preview.classList.toggle("has-photo", Boolean(pendingProfilePhoto));
  preview.setAttribute("aria-label", pendingProfilePhoto ? `${name || "Your"} profile photo preview` : `${name || "Your"} initials preview`);
}

function showProfileStage(role, name = "", photo = null, skipWithoutPhoto = false) {
  pendingProfileRole = role;
  pendingProfilePhoto = photo || null;
  skipProfilePhoto = skipWithoutPhoto;
  profileBackButton.hidden = role === "guest" && hasDirectInvitation();
  document.querySelector("#profile-name").value = name;
  document.querySelector("#profile-kicker").textContent = role === "host" ? "YOUR HOST INTRODUCTION" : "YOUR LITTLE INTRODUCTION";
  document.querySelector("#profile-title").innerHTML = "First, <em>your name.</em>";
  document.querySelector("#profile-form button[type='submit']").textContent = role === "host" ? "Create my gathering" : "Join the gathering";
  updateProfilePreview();
  showOnboardingStage("profile-stage");
}

function loadEventConfig() {
  const params = new URLSearchParams(window.location.search);
  if (params.has("eventDate") && params.has("eventTime")) {
    const date = params.get("eventDate");
    const time = params.get("eventTime");
    const requestedStart = params.get("eventStart");
    const start = new Date(requestedStart || `${date}T${time}:00`);
    if (!date || !time || Number.isNaN(start.getTime())) return defaultEvent;
    return {
      id: params.get("eventId") || createId(),
      title: params.get("eventTitle") || defaultEvent.title,
      host: params.get("eventHost") || defaultEvent.host,
      date,
      time,
      startAt: start.toISOString(),
      timeZone: params.get("eventZone") || Intl.DateTimeFormat().resolvedOptions().timeZone,
      coverScene: normalizeCoverScene(params.get("coverScene")),
      coverCaption: normalizeCoverCaption(params.get("coverCaption")),
    };
  }
  try {
    const stored = localStorage.getItem(EVENT_STORAGE_KEY);
    if (stored) {
      const saved = JSON.parse(stored);
      if (saved.id && saved.title && saved.host && saved.date && saved.time) {
        const start = new Date(saved.startAt || `${saved.date}T${saved.time}:00`);
        if (!Number.isNaN(start.getTime())) {
          return {
            ...saved,
            startAt: start.toISOString(),
            timeZone: saved.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
            coverScene: normalizeCoverScene(saved.coverScene),
            coverCaption: normalizeCoverCaption(saved.coverCaption),
          };
        }
      }
    }
  } catch (error) {
    console.error("Could not read the saved Kodaki event.", error);
  }
  return defaultEvent;
}

function saveEventConfig() {
  try {
    localStorage.setItem(EVENT_STORAGE_KEY, JSON.stringify(eventConfig));
  } catch (error) {
    console.error("Could not save the Kodaki event on this device.", error);
    showToast("Event settings could not be saved in this browser.");
  }
}

function getGuestStorageKey() {
  return `kodaki-guest-${eventConfig.id}`;
}

function getGuestIdStorageKey() {
  return `kodaki-guest-id-${eventConfig.id}`;
}

function getDeleteTokenStorageKey(eventId = eventConfig.id) {
  return `kodaki-delete-tokens-${eventId}`;
}

function getCurrentGuestId() {
  try {
    return localStorage.getItem(getGuestIdStorageKey()) || "";
  } catch (error) {
    console.error("Could not read the saved Kodaki guest ID.", error);
    return "";
  }
}

function ensureCurrentGuestId() {
  if (!currentGuestId) currentGuestId = createId();
  try {
    localStorage.setItem(getGuestIdStorageKey(), currentGuestId);
  } catch (error) {
    console.error("Could not save the Kodaki guest ID on this device.", error);
    showToast("Your guest ID could not be saved in this browser.");
  }
  return currentGuestId;
}

function getDeleteToken(photoId, eventId = eventConfig.id) {
  const tokenKey = `${eventId}:${photoId}`;
  if (deleteTokens.has(tokenKey)) return deleteTokens.get(tokenKey);
  try {
    const saved = JSON.parse(localStorage.getItem(getDeleteTokenStorageKey(eventId)) || "{}");
    const token = saved && saved[photoId];
    if (typeof token === "string") {
      deleteTokens.set(tokenKey, token);
      return token;
    }
  } catch (error) {
    console.error("Could not read saved photo deletion permissions.", error);
  }
  return "";
}

function saveDeleteToken(photoId, token, eventId = eventConfig.id) {
  deleteTokens.set(`${eventId}:${photoId}`, token);
  try {
    const saved = JSON.parse(localStorage.getItem(getDeleteTokenStorageKey(eventId)) || "{}");
    const tokens = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    tokens[photoId] = token;
    localStorage.setItem(getDeleteTokenStorageKey(eventId), JSON.stringify(tokens));
    return true;
  } catch (error) {
    console.error("Could not save this photo's deletion permission.", error);
    showToast("The photo is saved, but its delete permission could not be saved here.");
    return false;
  }
}

function clearDeleteToken(photoId, eventId = eventConfig.id) {
  deleteTokens.delete(`${eventId}:${photoId}`);
  try {
    const saved = JSON.parse(localStorage.getItem(getDeleteTokenStorageKey(eventId)) || "{}");
    if (saved && typeof saved === "object") {
      delete saved[photoId];
      localStorage.setItem(getDeleteTokenStorageKey(eventId), JSON.stringify(saved));
    }
  } catch (error) {
    console.error("Could not clear the saved photo deletion permission.", error);
  }
}

function getCurrentGuest() {
  try {
    return sessionStorage.getItem(getGuestStorageKey()) || "";
  } catch (error) {
    console.error("Could not read the saved guest name.", error);
    return "";
  }
}

function saveCurrentGuest(name, role) {
  currentGuest = name;
  currentProfileRole = role;
  ensureCurrentGuestId();
  try {
    sessionStorage.setItem(getGuestStorageKey(), name);
    sessionStorage.setItem(getProfileRoleStorageKey(), role);
  } catch (error) {
    console.error("Could not save the Kodaki profile for this session.", error);
  }
}

function saveCurrentProfilePhoto(photo) {
  currentProfilePhoto = photo || "";
  try {
    if (currentProfilePhoto) sessionStorage.setItem(getProfileStorageKey(), currentProfilePhoto);
    else sessionStorage.removeItem(getProfileStorageKey());
  } catch (error) {
    console.error("Could not save the profile photo for this session.", error);
    showToast("The profile photo could not be saved in this browser.");
  }
}

function setAvatarPhoto(avatar, name, photo) {
  avatar.textContent = photo ? "" : name.trim().charAt(0).toUpperCase() || "K";
  avatar.style.backgroundImage = photo ? `url("${photo}")` : "";
  avatar.classList.toggle("has-photo", Boolean(photo));
}

function eventStart() {
  return new Date(eventConfig.startAt || `${eventConfig.date}T${eventConfig.time}:00`);
}

function eventLocalDay(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en", {
      timeZone: eventConfig.timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch (error) {
    console.error("Could not format today's date in the event time zone.", error);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }
}

function formatEventDate() {
  return eventStart().toLocaleString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: eventConfig.timeZone,
  });
}

function updateCoverView() {
  const scene = normalizeCoverScene(eventConfig.coverScene);
  const caption = normalizeCoverCaption(eventConfig.coverCaption);
  const art = document.querySelector("#hero-art");
  art.dataset.scene = scene;
  art.setAttribute("aria-label", `${scene.replace("-", " ")} gathering illustration with the caption ${caption}`);
  document.querySelector("#art-caption-text").textContent = caption;
  document.querySelector("#art-time").textContent = eventStart().toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: eventConfig.timeZone,
  });
}

function updateEventView() {
  updateCoverView();
  const locked = eventStart().getTime() > Date.now();
  document.querySelector("#event-lock").hidden = !locked;
  document.querySelector("#event-content").hidden = locked;
  renderStickerBackdrop();
  if (locked) {
    document.querySelector("#lock-title").textContent = `${eventConfig.title}\nhasn't started yet.`;
    document.querySelector("#lock-description").textContent = "The camera opens when the event begins. Come back then to leave your little memories.";
    document.querySelector("#lock-date").textContent = formatEventDate();
    document.querySelector("#lock-host").textContent = `A little gathering hosted by ${eventConfig.host}`;
    return;
  }

  document.querySelector("#event-title").textContent = eventConfig.title;
  document.querySelector("#event-date-label").textContent = eventStart().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: eventConfig.timeZone }).toUpperCase();
  document.querySelector("#host-name").textContent = eventConfig.host;
  const hostPhoto = currentProfileRole === "host" && currentGuest === eventConfig.host ? currentProfilePhoto : "";
  setAvatarPhoto(document.querySelector("#host-initial"), eventConfig.host, hostPhoto);
  document.querySelector("#footer-host").textContent = `A little album hosted by ${eventConfig.host}`;
  document.querySelector("#join-strip").hidden = !currentGuest;
  document.querySelector("#welcome-name").textContent = currentGuest ? `Welcome, ${currentGuest}.` : "Welcome to the gathering.";
  setAvatarPhoto(document.querySelector("#guest-profile-avatar"), currentGuest || "K", currentProfilePhoto);
  document.querySelector("#guest-count").textContent = eventGuests.length
    ? `${eventGuests.length} here`
    : currentGuest ? "You're here" : "Come on in";
  document.querySelector("#open-camera").disabled = shotsTaken >= MAX_SHOTS || rollFinished;
  document.querySelector("#finish-panel").hidden = !currentGuest || shotsTaken === 0 || rollFinished;
}

function updateShotCount() {
  const remaining = MAX_SHOTS - shotsTaken;
  document.querySelector("#shots-left").textContent = remaining;
  document.querySelector("#shot-progress").style.width = `${(shotsTaken / MAX_SHOTS) * 100}%`;
  document.querySelector("#camera-button-label").textContent = remaining === 0 ? "Roll finished" : currentGuest ? "Take a photo" : "Add your name";
  document.querySelector("#open-camera").disabled = remaining === 0 || rollFinished;
  document.querySelector("#frame-number").textContent = String(shotsTaken + 1).padStart(2, "0");
  document.querySelector("#finish-panel").hidden = !currentGuest || shotsTaken === 0 || rollFinished;
}

function updatePhotoCount() {
  const photoCount = gallery.querySelectorAll(".photo-card").length;
  document.querySelector("#photo-count").textContent = photoCount;
  document.querySelector("#gallery-empty-state").hidden = photoCount > 0;
  gallery.classList.toggle("is-empty", photoCount === 0);
  document.querySelector("#make-collage").disabled = photoCount < 2;
}

function renderStickerBackdrop() {
  const lockLayer = document.querySelector("#lock-sticker-layer");
  const wallpaperLayer = document.querySelector("#event-wallpaper-layer");
  const waiting = eventStart().getTime() > Date.now();
  const hasStickers = eventStickers.length > 0;
  const titleKey = `${waiting}:${eventStickers.slice(0, 8).map((sticker) => sticker.id).join(",")}`;

  if (lockLayer.dataset.renderKey !== titleKey) {
    lockLayer.replaceChildren();
    lockLayer.hidden = !waiting || !hasStickers;
    if (waiting && hasStickers) {
      eventStickers.slice(0, 8).forEach((sticker, index) => {
        const option = STICKER_CHOICES.find((choice) => choice.id === sticker.stickerId);
        if (!option) return;
        const badge = document.createElement("span");
        badge.className = "title-event-sticker";
        badge.dataset.slot = String(index);
        badge.textContent = option.emoji;
        lockLayer.append(badge);
      });
    }
    lockLayer.dataset.renderKey = titleKey;
  }

  const showWallpaper = !waiting && hasStickers;
  document.body.classList.toggle("is-event-wallpaper", showWallpaper);
  wallpaperLayer.hidden = !showWallpaper;
  const wallpaperKey = showWallpaper
    ? `${eventStickers.map((sticker) => sticker.id).join(",")}:${window.innerWidth}x${window.innerHeight}`
    : "off";
  if (wallpaperLayer.dataset.renderKey === wallpaperKey) return;
  wallpaperLayer.replaceChildren();
  wallpaperLayer.dataset.renderKey = wallpaperKey;
  if (!showWallpaper) return;

  const cellWidth = 92;
  const cellHeight = 88;
  const columns = Math.max(1, Math.ceil(wallpaperLayer.clientWidth / cellWidth));
  const rows = Math.max(1, Math.ceil(wallpaperLayer.clientHeight / cellHeight));
  wallpaperLayer.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
  const count = Math.min(columns * rows, 600);
  for (let index = 0; index < count; index += 1) {
    const sticker = eventStickers[index % eventStickers.length];
    const option = STICKER_CHOICES.find((choice) => choice.id === sticker.stickerId);
    if (!option) continue;
    const icon = document.createElement("span");
    icon.className = "wallpaper-sticker";
    icon.textContent = option.emoji;
    icon.style.fontSize = `${22 + (index % 3) * 5}px`;
    icon.style.transform = `translateY(${(index % 2 ? 9 : -7)}px) rotate(${(index % 5 - 2) * 8}deg)`;
    wallpaperLayer.append(icon);
  }
}

function renderStickerBoard() {
  const lounge = document.querySelector("#sticker-lounge");
  const choices = document.querySelector("#sticker-choices");
  const status = document.querySelector("#sticker-daily-status");
  const isBeforeEvent = eventStart().getTime() > Date.now();
  lounge.hidden = !currentGuest || !isBeforeEvent;
  if (lounge.hidden) return;

  const day = eventLocalDay();
  const alreadyPosted = eventStickers.some((sticker) =>
    sticker.guestId === currentGuestId && sticker.day === day,
  );
  choices.replaceChildren();
  for (const option of STICKER_CHOICES) {
    const button = document.createElement("button");
    button.className = "sticker-choice";
    button.type = "button";
    button.disabled = !guestRegistrationComplete || stickerPostInFlight || alreadyPosted;
    button.setAttribute("aria-label", `${option.emoji} ${option.message}`);
    const emoji = document.createElement("span");
    emoji.className = "sticker-choice-emoji";
    emoji.textContent = option.emoji;
    const label = document.createElement("span");
    label.className = "sticker-choice-label";
    label.textContent = option.message;
    button.append(emoji, label);
    button.addEventListener("click", () => { void postSticker(option.id); });
    choices.append(button);
  }

  status.textContent = alreadyPosted
    ? "Your postcard is up for today. Come back tomorrow for another!"
    : guestRegistrationComplete
      ? "Pick one little hello for today — it will join the title and wallpaper."
      : "Getting your postcard ready…";
}

function createPhotoCard(photo) {
  const card = document.createElement("article");
  card.className = "photo-card";
  card.dataset.photoId = photo.id;

  const deleteToken = photo.guestId === currentGuestId ? getDeleteToken(photo.id) : "";
  if (deleteToken) card.dataset.mine = "true";

  const image = document.createElement("img");
  image.crossOrigin = "anonymous";
  image.src = photoServiceUrl("photo", {
    eventId: eventConfig.id,
    guestId: photo.guestId,
    photoId: photo.id,
  }).toString();
  image.alt = `A photo taken by ${photo.guestName}`;
  image.loading = "lazy";

  const select = document.createElement("button");
  select.className = "photo-select";
  select.type = "button";
  select.setAttribute("aria-label", `Select photo by ${photo.guestName} for collage`);
  select.setAttribute("aria-pressed", "false");

  const download = document.createElement("button");
  download.className = "photo-download";
  download.type = "button";
  download.setAttribute("aria-label", `Download photo by ${photo.guestName} as JPEG`);
  download.title = "Download JPEG";
  const downloadIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  downloadIcon.setAttribute("viewBox", "0 0 24 24");
  downloadIcon.setAttribute("aria-hidden", "true");
  const downloadPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  downloadPath.setAttribute("d", "M12 3v12m0 0 4-4m-4 4-4-4M5 19h14");
  downloadIcon.append(downloadPath);
  download.append(downloadIcon);

  const caption = document.createElement("div");
  caption.className = "photo-caption";
  const avatar = document.createElement("span");
  avatar.className = "caption-avatar avatar-mina";
  setAvatarPhoto(avatar, photo.guestName, photo.guestId === currentGuestId ? currentProfilePhoto : "");
  const byline = document.createElement("span");
  const owner = document.createElement("strong");
  owner.textContent = photo.guestName;
  const time = document.createElement("small");
  const createdAt = new Date(photo.createdAt);
  time.textContent = Number.isNaN(createdAt.getTime())
    ? "just now"
    : createdAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  byline.append(owner, time);
  caption.append(avatar, byline);
  card.append(image, select, download);

  if (deleteToken) {
    const remove = document.createElement("button");
    remove.className = "photo-delete";
    remove.type = "button";
    remove.setAttribute("aria-label", "Delete this photo");
    remove.title = "Delete photo";
    remove.textContent = "×";
    card.append(remove);
  }

  card.append(caption);
  return card;
}

async function downloadPhotoJpeg(card, button) {
  const image = card.querySelector("img");
  if (!image || !image.src) {
    showToast("This photo is not available to download.");
    return;
  }

  button.disabled = true;
  try {
    const response = await fetch(image.src);
    if (!response.ok) {
      throw new Error(await getPhotoServiceError(
        response,
        "This photo could not be downloaded. Please try again.",
      ));
    }

    const blob = await response.blob();
    const contentType = blob.type.split(";")[0].trim().toLowerCase();
    const signature = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
    if (
      !blob.size ||
      contentType !== "image/jpeg" ||
      signature[0] !== 0xff ||
      signature[1] !== 0xd8 ||
      signature[2] !== 0xff
    ) {
      throw new Error("The photo is not available as a valid JPEG.");
    }

    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const photoSuffix = card.dataset.photoId.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "memory";
    link.href = downloadUrl;
    link.download = `kodaki-photo-${eventLocalDay()}-${photoSuffix}.jpg`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    showToast("Photo downloaded as a JPEG.");
  } catch (error) {
    console.error("Could not download the event photo as a JPEG.", error);
    showToast(error.message || "This photo could not be downloaded. Please try again.");
  } finally {
    button.disabled = false;
  }
}

function renderEventPhotos(photos) {
  galleryRevision += 1;
  const photoIds = new Set(photos.map((photo) => photo.id));
  for (const id of selectedPhotos) {
    if (!photoIds.has(id)) selectedPhotos.delete(id);
  }
  const cards = photos.map(createPhotoCard);
  gallery.replaceChildren(document.querySelector("#gallery-empty-state"), ...cards);
  updatePhotoCount();
  updateSelection();
}

function resetEventGallery() {
  selectedPhotos.clear();
  renderEventPhotos([]);
}

async function refreshEventPhotos(notify = true) {
  if (eventStart().getTime() > Date.now() || photoRefreshInFlight) return;
  const requestedEventId = eventConfig.id;
  const requestedGuestId = currentGuest ? ensureCurrentGuestId() : "";
  const requestedGalleryRevision = galleryRevision;
  photoRefreshInFlight = true;
  try {
    const response = await fetch(photoServiceUrl("photos", {
      eventId: requestedEventId,
      guestId: requestedGuestId,
    }));
    if (!response.ok) {
      throw new Error(await getPhotoServiceError(
        response,
        "Shared photos could not be loaded. Check your connection and try again.",
      ));
    }

    const result = await response.json();
    if (
      !result ||
      !Array.isArray(result.photos) ||
      !Number.isInteger(result.shotsTaken) ||
      result.shotsTaken < 0 ||
      result.shotsTaken > MAX_SHOTS
    ) {
      throw new Error("The shared album returned an invalid response.");
    }
    if (eventConfig.id !== requestedEventId || galleryRevision !== requestedGalleryRevision) return;

    renderEventPhotos(result.photos);
    if (currentGuest && requestedGuestId === currentGuestId) {
      const wasFinished = rollFinished;
      const shotWasRestored = result.shotsTaken < shotsTaken;
      shotsTaken = result.shotsTaken;
      rollFinished = shotWasRestored
        ? shotsTaken >= MAX_SHOTS
        : rollFinished || shotsTaken >= MAX_SHOTS;
      updateShotCount();
      updateEventView();
      if (rollFinished && !wasFinished) finishRoll();
    }
    photoStorageErrorShown = false;
  } catch (error) {
    console.error("Could not load photos from the shared event album.", error);
    if (notify || !photoStorageErrorShown) showToast(error.message);
    photoStorageErrorShown = true;
  } finally {
    photoRefreshInFlight = false;
  }
}

async function refreshEventGuests({ notify = true } = {}) {
  if (guestRefreshInFlight) return;
  const requestedEventId = eventConfig.id;
  guestRefreshInFlight = true;
  try {
    const response = await fetch(photoServiceUrl("guests", { eventId: requestedEventId }));
    if (!response.ok) {
      throw new Error(await getPhotoServiceError(
        response,
        "The guest list could not be loaded. Check your connection and try again.",
      ));
    }

    const result = await response.json();
    if (
      !result ||
      !Array.isArray(result.guests) ||
      !result.guests.every((guest) =>
        guest &&
        typeof guest.id === "string" &&
        typeof guest.name === "string" &&
        typeof guest.hasProfilePhoto === "boolean",
      )
    ) {
      throw new Error("The shared guest list returned an invalid response.");
    }
    if (eventConfig.id !== requestedEventId) return;

    const newGuests = eventGuestsInitialized
      ? result.guests.filter((guest) =>
        !knownGuestIds.has(guest.id) && guest.id !== currentGuestId,
      )
      : [];
    const rosterChanged = result.guests.length !== eventGuests.length ||
      result.guests.some((guest, index) => {
        const current = eventGuests[index];
        return !current ||
          current.id !== guest.id ||
          current.name !== guest.name ||
          current.hasProfilePhoto !== guest.hasProfilePhoto;
      });
    for (const guest of result.guests) knownGuestIds.add(guest.id);
    eventGuests = result.guests;
    eventGuestsInitialized = true;
    if (rosterChanged) renderGuestStack(eventGuests);
    if (notify && newGuests.length) showJoinNotification(newGuests);
    guestListErrorShown = false;
  } catch (error) {
    console.error("Could not load guests for the shared event.", error);
    if (eventConfig.id !== requestedEventId) return;
    if (!guestListErrorShown) {
      showToast(error.message || "The guest list could not be loaded. Please try again.");
    }
    guestListErrorShown = true;
  } finally {
    guestRefreshInFlight = false;
  }
}

async function registerCurrentGuest() {
  if (!currentGuest || guestRegistrationComplete || guestRegistrationInFlight) return;
  guestRegistrationInFlight = true;
  const eventId = eventConfig.id;
  const guestId = ensureCurrentGuestId();
  try {
    const response = await fetch(photoServiceUrl("guests"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventId,
        guestId,
        guestName: currentGuest,
        profilePhoto: currentProfilePhoto,
      }),
    });
    if (!response.ok) {
      throw new Error(await getPhotoServiceError(
        response,
        "You could not be added to the guest list. Check your connection and try again.",
      ));
    }

    const result = await response.json();
    if (!result || !result.guest || result.guest.id !== guestId) {
      throw new Error("The guest service returned an invalid registration.");
    }
    if (eventConfig.id !== eventId) return;

    guestRegistrationComplete = true;
    guestRegistrationErrorShown = false;
    if (result.cleanupPending && result.message) showToast(result.message);
    knownGuestIds.add(guestId);
    const existingIndex = eventGuests.findIndex((guest) => guest.id === guestId);
    if (existingIndex < 0) eventGuests.unshift(result.guest);
    else eventGuests[existingIndex] = result.guest;
    renderGuestStack(eventGuests);
    renderStickerBoard();
    void refreshEventGuests({ notify: true });
  } finally {
    guestRegistrationInFlight = false;
  }
}

async function refreshEventStickers({ notify = true } = {}) {
  const requestedEventId = eventConfig.id;
  if (stickerRefreshInFlight && stickerRefreshEventId === requestedEventId) return;
  stickerRefreshInFlight = true;
  stickerRefreshEventId = requestedEventId;
  try {
    const response = await fetch(photoServiceUrl("stickers", { eventId: requestedEventId }));
    if (!response.ok) {
      throw new Error(await getPhotoServiceError(
        response,
        "The postcard wall could not be loaded. Check your connection and try again.",
      ));
    }

    const result = await response.json();
    if (
      !result ||
      !Array.isArray(result.stickers) ||
      !result.stickers.every((sticker) =>
        sticker &&
        typeof sticker.id === "string" &&
        typeof sticker.guestId === "string" &&
        typeof sticker.guestName === "string" &&
        STICKER_CHOICES.some((option) => option.id === sticker.stickerId) &&
        /^\d{4}-\d{2}-\d{2}$/.test(sticker.day) &&
        typeof sticker.createdAt === "string",
      )
    ) {
      throw new Error("The shared postcard wall returned an invalid response.");
    }
    if (eventConfig.id !== requestedEventId) return;

    eventStickers = result.stickers;
    renderStickerBoard();
    renderStickerBackdrop();
    stickerErrorShown = false;
  } catch (error) {
    console.error("Could not load stickers for the shared event.", error);
    if (eventConfig.id === requestedEventId && (notify || !stickerErrorShown)) {
      showToast(error.message || "The postcard wall could not be loaded. Please try again.");
    }
    stickerErrorShown = true;
  } finally {
    if (stickerRefreshEventId === requestedEventId) {
      stickerRefreshInFlight = false;
      stickerRefreshEventId = "";
    }
  }
}

async function postSticker(stickerId) {
  if (!currentGuest || !guestRegistrationComplete || stickerPostInFlight) return;
  if (!STICKER_CHOICES.some((option) => option.id === stickerId)) {
    showToast("Choose one of the postcard stickers.");
    return;
  }
  if (eventStart().getTime() <= Date.now()) {
    showToast("The gathering has started; your stickers are already part of the celebration.");
    renderStickerBoard();
    return;
  }
  if (eventStickers.some((sticker) =>
    sticker.guestId === currentGuestId && sticker.day === eventLocalDay(),
  )) {
    renderStickerBoard();
    showToast("You've already left today's sticker. Come back tomorrow!");
    return;
  }

  stickerPostInFlight = true;
  renderStickerBoard();
  const eventId = eventConfig.id;
  const guestId = ensureCurrentGuestId();
  try {
    const response = await fetch(photoServiceUrl("stickers"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventId,
        guestId,
        stickerId,
        eventStart: eventStart().toISOString(),
        timeZone: eventConfig.timeZone,
      }),
    });
    if (!response.ok) {
      throw new Error(await getPhotoServiceError(
        response,
        "Your sticker could not be posted. Please try again.",
      ));
    }

    const result = await response.json();
    if (
      !result ||
      !result.sticker ||
      result.sticker.guestId !== guestId ||
      result.sticker.stickerId !== stickerId
    ) {
      throw new Error("The postcard sticker service returned an invalid confirmation.");
    }
    if (eventConfig.id !== eventId) return;
    eventStickers = [result.sticker, ...eventStickers.filter((sticker) => sticker.id !== result.sticker.id)];
    renderStickerBoard();
    renderStickerBackdrop();
    showToast("Your little hello is on the postcard wall!");
  } catch (error) {
    console.error("Could not post a postcard sticker.", error);
    if (eventConfig.id === eventId) {
      showToast(error.message || "Your sticker could not be posted. Please try again.");
    }
  } finally {
    stickerPostInFlight = false;
    renderStickerBoard();
  }
}

function reportGuestRegistrationError(error) {
  console.error("Could not register this guest for the event.", error);
  if (!guestRegistrationErrorShown) {
    showToast(error.message || "You could not be added to the guest list. Please try again.");
  }
  guestRegistrationErrorShown = true;
}

function updateSelection() {
  document.querySelector("#selected-count").textContent = selectedPhotos.size;
  for (const card of gallery.querySelectorAll(".photo-card")) {
    const selected = selectedPhotos.has(card.dataset.photoId);
    card.classList.toggle("is-selected", selected);
    card.querySelector(".photo-select").setAttribute("aria-pressed", String(selected));
  }
  renderCollage();
}

async function addPhoto(source) {
  if (!currentGuest) {
    showProfileStage("guest");
    return;
  }
  if (shotsTaken >= MAX_SHOTS || rollFinished) {
    showToast("Your camera roll is finished.");
    return;
  }
  const guestId = ensureCurrentGuestId();
  const photoId = createId();
  const deleteToken = createDeleteToken();
  const eventId = eventConfig.id;
  const response = await fetch(photoServiceUrl("photos"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      eventId,
      guestId,
      guestName: currentGuest,
      photoId,
      deleteToken,
      image: source,
    }),
  });
  if (!response.ok) {
    throw new Error(await getPhotoServiceError(
      response,
      "Your photo could not be saved. Check your connection and try again.",
    ));
  }
  const result = await response.json();
  if (
    !result ||
    !result.photo ||
    !Number.isInteger(result.shotsTaken) ||
    typeof result.deleteToken !== "string"
  ) {
    throw new Error("The shared album returned an invalid save confirmation.");
  }

  saveDeleteToken(result.photo.id, result.deleteToken, eventId);
  if (eventConfig.id !== eventId) return;
  shotsTaken = result.shotsTaken;
  rollFinished = shotsTaken >= MAX_SHOTS;
  galleryRevision += 1;
  gallery.prepend(createPhotoCard(result.photo));
  updateShotCount();
  updatePhotoCount();
  showToast("Your moment is in the shared album.");
  if (shotsTaken === MAX_SHOTS) finishRoll();
}

async function deletePhoto(card) {
  const id = card.dataset.photoId;
  const eventId = eventConfig.id;
  const deleteToken = getDeleteToken(id);
  if (!deleteToken) {
    showToast("This device does not have permission to delete that photo.");
    return;
  }
  try {
    const response = await fetch(photoServiceUrl("photos"), {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventId,
        guestId: currentGuestId,
        photoId: id,
        deleteToken,
      }),
    });
    if (!response.ok) {
      throw new Error(await getPhotoServiceError(response, "That photo could not be deleted."));
    }
    const result = await response.json();
    if (
      !result ||
      result.deleted !== true ||
      !Number.isInteger(result.shotsTaken) ||
      result.shotsTaken < 0 ||
      result.shotsTaken > MAX_SHOTS
    ) {
      throw new Error("The shared album returned an invalid deletion confirmation.");
    }
    const shotRestored = result.shotsTaken < shotsTaken;
    selectedPhotos.delete(id);
    clearDeleteToken(id, eventId);
    shotsTaken = result.shotsTaken;
    rollFinished = shotsTaken >= MAX_SHOTS;
    galleryRevision += 1;
    card.remove();
    updateShotCount();
    updateEventView();
    updatePhotoCount();
    updateSelection();
    showToast(result.cleanupPending
      ? `${result.message}${shotRestored ? " One shot is back in your roll." : ""}`
      : shotRestored
        ? "Photo deleted. One shot is back in your roll."
        : "Photo deleted from the shared album.");
  } catch (error) {
    console.error("Could not delete the photo from the shared album.", error);
    showToast(error.message || "That photo could not be deleted. Try again.");
  }
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  cameraVideo.srcObject = null;
  cameraView.classList.remove("is-live");
  cameraPlaceholder.hidden = false;
  captureButton.disabled = true;
  cameraSwitchButton.disabled = true;
}

async function startCamera(facingMode) {
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  cameraVideo.srcObject = null;
  cameraView.classList.remove("is-live");
  cameraPlaceholder.hidden = false;
  captureButton.disabled = true;
  cameraSwitchButton.disabled = true;

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facingMode } },
      audio: false,
    });
    if (!cameraDialog.open) {
      stream.getTracks().forEach((track) => track.stop());
      return false;
    }

    cameraStream = stream;
    cameraVideo.srcObject = stream;
    await cameraVideo.play();
    if (!cameraDialog.open) {
      stopCamera();
      return false;
    }

    const cameraTrack = stream.getVideoTracks()[0];
    const activeFacingMode = cameraTrack && typeof cameraTrack.getSettings === "function"
      ? cameraTrack.getSettings().facingMode
      : "";
    cameraFacingMode = activeFacingMode === "user" || activeFacingMode === "environment"
      ? activeFacingMode
      : facingMode;
    cameraView.classList.add("is-live");
    cameraPlaceholder.hidden = true;
    captureButton.disabled = false;
    cameraSwitchButton.disabled = false;
    cameraSwitchButton.textContent = cameraFacingMode === "environment"
      ? "Switch to front camera"
      : "Switch to rear camera";
    document.querySelector("#camera-message").textContent = cameraFacingMode === facingMode
      ? "Kodaki only takes photos with your camera. No uploads, just moments."
      : `The ${facingMode === "user" ? "front" : "rear"} camera isn't available. Using the ${cameraFacingMode === "user" ? "front" : "rear"} camera instead.`;
    document.querySelector("#camera-hint").textContent = "Your camera is ready";
    return true;
  } catch (error) {
    if (stream) stream.getTracks().forEach((track) => track.stop());
    if (cameraStream === stream) cameraStream = null;
    cameraVideo.srcObject = null;
    cameraView.classList.remove("is-live");
    cameraPlaceholder.hidden = false;
    captureButton.disabled = true;
    cameraSwitchButton.disabled = !cameraDialog.open;
    document.querySelector("#camera-message").textContent = "Camera access is required to take a Kodaki photo. Check your browser permissions and try again.";
    document.querySelector("#camera-hint").textContent = "No photo-library uploads";
    console.error("Could not start the event camera.", error);
    return false;
  }
}

async function openCamera() {
  if (!currentGuest) {
    showProfileStage("guest");
    return;
  }
  if (shotsTaken >= MAX_SHOTS || rollFinished) {
    showToast("Your camera roll is finished.");
    return;
  }
  cameraDialog.showModal();
  cameraPlaceholder.hidden = false;
  captureButton.disabled = true;
  cameraSwitchButton.disabled = true;
  cameraSwitchButton.textContent = cameraFacingMode === "environment"
    ? "Switch to front camera"
    : "Switch to rear camera";
  document.querySelector("#camera-message").textContent = "Kodaki only takes photos with your camera. No uploads, just moments.";
  document.querySelector("#camera-hint").textContent = "Camera access required";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    document.querySelector("#camera-message").textContent = "Camera access needs a secure connection (HTTPS). Open this event over HTTPS and allow camera access.";
    return;
  }
  await startCamera(cameraFacingMode);
}

async function switchCamera() {
  if (cameraSwitchButton.disabled) return;
  const previousFacingMode = cameraFacingMode;
  const nextFacingMode = cameraFacingMode === "environment" ? "user" : "environment";
  document.querySelector("#camera-message").textContent = "Switching cameras…";
  document.querySelector("#camera-hint").textContent = "Switching cameras…";
  const switched = await startCamera(nextFacingMode);
  if (!switched && cameraDialog.open) {
    const restored = await startCamera(previousFacingMode);
    if (restored) {
      document.querySelector("#camera-message").textContent = `The ${nextFacingMode === "user" ? "front" : "rear"} camera isn't available. Staying with the ${previousFacingMode === "user" ? "front" : "rear"} camera.`;
    }
  }
}

function stopProfileCamera() {
  if (profileCameraStream) {
    profileCameraStream.getTracks().forEach((track) => track.stop());
    profileCameraStream = null;
  }
  profileVideo.srcObject = null;
  profileCameraView.classList.remove("is-live");
  profileCaptureButton.disabled = true;
}

async function openProfileCamera() {
  profileCameraDialog.showModal();
  document.querySelector("#profile-camera-placeholder").hidden = false;
  profileCaptureButton.disabled = true;
  document.querySelector("#profile-camera-message").textContent = "Your profile photo is captured only with your camera. No uploads.";
  document.querySelector("#profile-camera-hint").textContent = "Camera access required";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    document.querySelector("#profile-camera-message").textContent = "Camera access needs a secure connection (HTTPS). You can use your initials for now.";
    return;
  }
  try {
    profileCameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "user" } }, audio: false });
    profileVideo.srcObject = profileCameraStream;
    profileCameraView.classList.add("is-live");
    document.querySelector("#profile-camera-placeholder").hidden = true;
    await profileVideo.play();
    profileCaptureButton.disabled = false;
    document.querySelector("#profile-camera-hint").textContent = "Your camera is ready";
  } catch (error) {
    stopProfileCamera();
    document.querySelector("#profile-camera-message").textContent = "Camera access wasn't available. Check your browser permissions, or continue with your initials.";
    document.querySelector("#profile-camera-hint").textContent = "No photo-library uploads";
    console.error("Could not start the profile camera.", error);
  }
}

function captureProfilePhoto() {
  if (!profileVideo.videoWidth || !profileVideo.videoHeight) {
    document.querySelector("#profile-camera-message").textContent = "Your camera is still getting ready. Hold on a moment and try again.";
    return;
  }
  const side = Math.min(profileVideo.videoWidth, profileVideo.videoHeight);
  const left = (profileVideo.videoWidth - side) / 2;
  const top = (profileVideo.videoHeight - side) / 2;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext("2d");
  if (!context) {
    showToast("This camera could not capture a profile photo. Please try again.");
    return;
  }
  context.drawImage(profileVideo, left, top, side, side, 0, 0, canvas.width, canvas.height);
  pendingProfilePhoto = canvas.toDataURL("image/jpeg", 0.82);
  skipProfilePhoto = false;
  updateProfilePreview();
  profileCameraDialog.close();
  showToast("Your camera portrait is ready.");
}

function finishRoll() {
  if (shotsTaken === 0) return;
  rollFinished = true;
  document.querySelector("#message-panel").hidden = false;
  document.querySelector("#finish-panel").hidden = true;
  document.querySelector("#finish-title").textContent = shotsTaken === MAX_SHOTS ? "That's a lovely little roll." : "Your camera roll is complete.";
  document.querySelector("#open-camera").disabled = true;
  document.querySelector("#camera-button-label").textContent = "Roll finished";
  document.querySelector("#message-panel").scrollIntoView({ behavior: "smooth", block: "center" });
}

function invitationURL() {
  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set("eventId", eventConfig.id);
  url.searchParams.set("eventTitle", eventConfig.title);
  url.searchParams.set("eventHost", eventConfig.host);
  url.searchParams.set("eventDate", eventConfig.date);
  url.searchParams.set("eventTime", eventConfig.time);
  url.searchParams.set("eventStart", eventStart().toISOString());
  url.searchParams.set("eventZone", eventConfig.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone);
  url.searchParams.set("coverScene", normalizeCoverScene(eventConfig.coverScene));
  url.searchParams.set("coverCaption", normalizeCoverCaption(eventConfig.coverCaption));
  return url.toString();
}

function setInviteTab(tab) {
  const isQR = tab === "qr";
  document.querySelector("#link-tab").classList.toggle("is-active", !isQR);
  document.querySelector("#qr-tab").classList.toggle("is-active", isQR);
  document.querySelector("#link-tab").setAttribute("aria-selected", String(!isQR));
  document.querySelector("#qr-tab").setAttribute("aria-selected", String(isQR));
  document.querySelector("#link-panel").hidden = isQR;
  document.querySelector("#qr-panel").hidden = !isQR;
  if (isQR) renderQRCode();
}

function renderQRCode() {
  const container = document.querySelector("#qr-code");
  if (container.dataset.ready) return;
  if (typeof window.QRCode !== "function") {
    container.textContent = "The QR code library did not load. Use the invitation link instead.";
    showToast("QR code is unavailable. The event link is still ready to copy.");
    return;
  }
  container.replaceChildren();
  new window.QRCode(container, {
    text: invitationURL(),
    width: 220,
    height: 220,
    colorDark: "#38372f",
    colorLight: "#fffdf8",
    correctLevel: window.QRCode.CorrectLevel.M,
  });
  container.dataset.ready = "true";
  document.querySelector("#download-qr").disabled = false;
}

function renderCollage() {
  const preview = document.querySelector("#collage-preview");
  const instruction = document.querySelector("#collage-instruction");
  const selectedHint = document.querySelector("#selected-hint");
  const saveButton = document.querySelector("#save-collage");
  const note = document.querySelector("#collage-note").value.trim();
  const cards = [...selectedPhotos].map((id) => gallery.querySelector(`[data-photo-id="${CSS.escape(id)}"]`)).filter(Boolean);

  if (cards.length < 2) {
    preview.innerHTML = '<div class="collage-empty"><span>✳</span><p>Your collage will find its shape here.</p></div>';
    instruction.textContent = "Pick 2–10 photos from the album to make a collage.";
    selectedHint.textContent = cards.length === 0 ? "Choose at least 2 photos" : "Choose 1 more photo";
    saveButton.disabled = true;
    return;
  }

  const tiles = document.createElement("div");
  tiles.className = "collage-tiles";
  tiles.dataset.count = cards.length;
  const columns = cards.length < 3 ? 2 : cards.length < 7 ? 3 : 4;
  tiles.style.gridTemplateColumns = `repeat(${columns}, 1fr)`;
  for (const card of cards) {
    const image = document.createElement("img");
    image.crossOrigin = "anonymous";
    image.src = card.querySelector("img").src;
    image.alt = card.querySelector("img").alt;
    tiles.append(image);
  }
  preview.replaceChildren(tiles);
  if (note) {
    const caption = document.createElement("div");
    caption.className = "collage-note-preview";
    caption.textContent = note;
    preview.append(caption);
  }
  instruction.textContent = `${cards.length} little moments, all in one place.`;
  selectedHint.textContent = `${cards.length} photos selected`;
  saveButton.disabled = false;
}

function waitForCollageImage(image) {
  if (image.complete) {
    return image.naturalWidth > 0
      ? Promise.resolve()
      : Promise.reject(new Error("One of the selected photos could not be loaded."));
  }
  return new Promise((resolve, reject) => {
    image.addEventListener("load", resolve, { once: true });
    image.addEventListener("error", () => reject(new Error("One of the selected photos could not be loaded.")), { once: true });
  });
}

function drawCoverImage(context, image, x, y, width, height) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const sourceWidth = width / scale;
  const sourceHeight = height / scale;
  const sourceX = (image.naturalWidth - sourceWidth) / 2;
  const sourceY = (image.naturalHeight - sourceHeight) / 2;
  context.drawImage(
    image,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    x,
    y,
    width,
    height,
  );
}

async function saveCollageJpeg() {
  const saveButton = document.querySelector("#save-collage");
  const tiles = document.querySelector("#collage-preview .collage-tiles");
  if (!tiles) return;
  const images = [...tiles.querySelectorAll("img")];
  if (images.length < 2) return;

  saveButton.disabled = true;
  try {
    await Promise.all(images.map(waitForCollageImage));
    const tileBounds = tiles.getBoundingClientRect();
    if (!tileBounds.width || !tileBounds.height) {
      throw new Error("The collage preview is not ready yet. Please try again.");
    }

    const padding = 34;
    const titleHeight = 116;
    const note = document.querySelector("#collage-note").value.trim();
    const footerHeight = note ? 54 : 18;
    const pageWidth = tileBounds.width + padding * 2;
    const pageHeight = titleHeight + tileBounds.height + footerHeight;
    const scale = Math.min(3, 1600 / pageWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(pageWidth * scale);
    canvas.height = Math.ceil(pageHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser could not prepare the JPEG image.");
    context.scale(scale, scale);
    context.fillStyle = "#f5f1e8";
    context.fillRect(0, 0, pageWidth, pageHeight);

    context.fillStyle = "#74765e";
    context.font = "700 10px sans-serif";
    context.fillText("A LITTLE SOMETHING TO KEEP", padding, 20);
    context.fillStyle = "#38372f";
    context.font = "500 28px Georgia, serif";
    context.fillText("Your day, in pieces.", padding, 58);
    context.fillStyle = "#68675d";
    context.font = "11px sans-serif";
    context.fillText(`${images.length} little moments, all in one place.`, padding, 80);

    const tileTop = titleHeight;
    context.fillStyle = "#e8e1d4";
    context.fillRect(padding, tileTop, tileBounds.width, tileBounds.height);
    for (const image of images) {
      const bounds = image.getBoundingClientRect();
      drawCoverImage(
        context,
        image,
        padding + bounds.left - tileBounds.left,
        tileTop + bounds.top - tileBounds.top,
        bounds.width,
        bounds.height,
      );
    }

    if (note) {
      context.fillStyle = "#38372f";
      context.textAlign = "center";
      let fontSize = 16;
      context.font = `italic ${fontSize}px Georgia, serif`;
      while (context.measureText(note).width > pageWidth - 36 && fontSize > 11) {
        fontSize -= 1;
        context.font = `italic ${fontSize}px Georgia, serif`;
      }
      context.fillText(note, pageWidth / 2, tileTop + tileBounds.height + 30);
    }

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("This browser could not create the JPEG image."));
      }, "image/jpeg", 0.92);
    });
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = `kodaki-collage-${eventLocalDay()}.jpg`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    showToast("Your collage downloaded as a JPEG.");
  } catch (error) {
    console.error("Could not export the event collage as a JPEG.", error);
    showToast(error.message || "The collage could not be saved. Please try again.");
  } finally {
    renderCollage();
  }
}

function openSetupDialog() {
  document.querySelector("#event-name").value = eventConfig.title;
  document.querySelector("#host-input").value = eventConfig.host;
  document.querySelector("#cover-scene").value = normalizeCoverScene(eventConfig.coverScene);
  document.querySelector("#cover-caption").value = normalizeCoverCaption(eventConfig.coverCaption);
  document.querySelector("#event-date").value = eventConfig.date;
  document.querySelector("#event-time").value = eventConfig.time;
  const isTodayMode = eventConfig.date === todayISO && eventConfig.time === "00:00";
  document.querySelector(`input[name="when"][value="${isTodayMode ? "today" : "scheduled"}"]`).checked = true;
  document.querySelector("#event-datetime").hidden = isTodayMode;
  const isEditing = currentProfileRole === "host" && Boolean(currentGuest);
  const form = document.querySelector("#setup-form");
  form.dataset.mode = isEditing ? "edit" : "create";
  form.querySelector(".dialog-submit").textContent = isEditing ? "Save changes" : "Save event";
  document.querySelector("#setup-dialog").showModal();
}

document.querySelector("#manage-event").addEventListener("click", openSetupDialog);
document.querySelector("#host-choice").addEventListener("click", openSetupDialog);
document.querySelector("#guest-choice").addEventListener("click", () => {
  const params = new URLSearchParams(window.location.search);
  if (params.has("eventDate") && params.has("eventTime")) {
    showProfileStage("guest");
  } else {
    showOnboardingStage("invite-stage");
  }
});
document.querySelector("#back-to-roles").addEventListener("click", () => showOnboardingStage("welcome-stage"));
document.querySelector("#profile-back").addEventListener("click", () => showOnboardingStage("welcome-stage"));
document.querySelector("#skip-intro").addEventListener("click", () => {
  clearTimeout(introTimer);
  showOnboardingStage("welcome-stage");
});

document.querySelector("#invite-entry-form").addEventListener("submit", (event) => {
  event.preventDefault();
  let invite;
  try {
    invite = new URL(document.querySelector("#invite-url").value.trim(), window.location.href);
  } catch (error) {
    showToast("That doesn't look like a Kodaki invitation link.");
    return;
  }
  if (invite.origin !== window.location.origin || invite.pathname !== window.location.pathname) {
    showToast("Use a Kodaki invitation link for this website.");
    return;
  }
  const params = invite.searchParams;
  const date = params.get("eventDate");
  const time = params.get("eventTime");
  const start = new Date(params.get("eventStart") || `${date}T${time}:00`);
  if (!date || !time || Number.isNaN(start.getTime())) {
    showToast("That invitation link is missing its event details.");
    return;
  }
  eventConfig = {
    id: params.get("eventId") || createId(),
    title: params.get("eventTitle") || "A little gathering",
    host: params.get("eventHost") || "Your host",
    date,
    time,
    startAt: start.toISOString(),
    timeZone: params.get("eventZone") || Intl.DateTimeFormat().resolvedOptions().timeZone,
    coverScene: normalizeCoverScene(params.get("coverScene")),
    coverCaption: normalizeCoverCaption(params.get("coverCaption")),
  };
  currentGuest = "";
  currentGuestId = getCurrentGuestId();
  deleteTokens.clear();
  currentProfileRole = "guest";
  currentProfilePhoto = "";
  shotsTaken = 0;
  rollFinished = false;
  messages = [];
  resetEventGallery();
  resetEventGuestList();
  document.querySelector("#message-list").replaceChildren();
  document.querySelector("#guest-message").value = "";
  document.querySelector("#message-panel").hidden = true;
  document.querySelector("#message-count").textContent = "0 / 280";
  document.querySelector("#collage-note").value = "";
  eventStickers = [];
  stickerErrorShown = false;
  window.history.replaceState(null, "", invite.toString());
  updateEventView();
  showProfileStage("guest");
  void refreshEventStickers();
});

document.querySelector("#close-setup").addEventListener("click", () => document.querySelector("#setup-dialog").close());
document.querySelectorAll('input[name="when"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    document.querySelector("#event-datetime").hidden = radio.value !== "scheduled";
    if (radio.value === "scheduled" && !document.querySelector("#event-date").value) {
      document.querySelector("#event-date").value = todayISO;
    }
  });
});

document.querySelector("#setup-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const isEditing = event.currentTarget.dataset.mode === "edit";
  const scheduled = form.get("when") === "scheduled";
  const date = scheduled ? String(form.get("date")) : todayISO;
  const time = scheduled ? String(form.get("time")) : "00:00";
  if (!date || !time || Number.isNaN(new Date(`${date}T${time}:00`).getTime())) {
    showToast("Choose a valid date and start time.");
    return;
  }
  eventConfig = {
    ...eventConfig,
    id: isEditing ? eventConfig.id : createId(),
    title: String(form.get("title")).trim(),
    host: String(form.get("host")).trim(),
    date,
    time,
    startAt: new Date(`${date}T${time}:00`).toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    coverScene: normalizeCoverScene(String(form.get("coverScene") || "")),
    coverCaption: normalizeCoverCaption(String(form.get("coverCaption") || "")),
  };
  if (isEditing) {
    if (currentGuest !== eventConfig.host) {
      saveCurrentGuest(eventConfig.host, "host");
      guestRegistrationComplete = false;
    }
    saveEventConfig();
    event.currentTarget.closest("dialog").close();
    updateEventView();
    updateShotCount();
    renderStickerBoard();
    if (!guestRegistrationComplete) void registerCurrentGuest().catch(reportGuestRegistrationError);
    return;
  }

  currentGuest = "";
  currentGuestId = getCurrentGuestId();
  deleteTokens.clear();
  currentProfileRole = "host";
  currentProfilePhoto = "";
  shotsTaken = 0;
  rollFinished = false;
  messages = [];
  eventStickers = [];
  stickerErrorShown = false;
  resetEventGallery();
  resetEventGuestList();
  document.querySelector("#message-list").replaceChildren();
  document.querySelector("#guest-message").value = "";
  document.querySelector("#message-panel").hidden = true;
  document.querySelector("#message-count").textContent = "0 / 280";
  document.querySelector("#collage-note").value = "";
  updateSelection();
  updatePhotoCount();
  document.querySelector("#qr-code").replaceChildren();
  delete document.querySelector("#qr-code").dataset.ready;
  document.querySelector("#download-qr").disabled = true;
  saveEventConfig();
  event.currentTarget.closest("dialog").close();
  updateEventView();
  updateShotCount();
  showProfileStage("host", eventConfig.host);
  renderStickerBoard();
  void refreshEventStickers();
});

document.querySelector("#share-event").addEventListener("click", () => {
  document.querySelector("#invite-link").value = invitationURL();
  setInviteTab("link");
  inviteDialog.showModal();
});
document.querySelector("#close-invite").addEventListener("click", () => inviteDialog.close());
document.querySelector("#link-tab").addEventListener("click", () => setInviteTab("link"));
document.querySelector("#qr-tab").addEventListener("click", () => setInviteTab("qr"));
document.querySelector("#copy-invite").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(document.querySelector("#invite-link").value);
    showToast("Event link copied — send it to your guests.");
  } catch (error) {
    document.querySelector("#invite-link").select();
    showToast("Copy wasn't available. Select and copy the event link.");
  }
});
document.querySelector("#download-qr").addEventListener("click", () => {
  const canvas = document.querySelector("#qr-code canvas");
  const image = document.querySelector("#qr-code img");
  const link = document.createElement("a");
  link.download = "kodaki-invitation-qr.png";
  link.href = canvas ? canvas.toDataURL("image/png") : image ? image.src : "";
  if (!link.href) {
    showToast("The QR image is not ready yet.");
    return;
  }
  link.click();
});

document.querySelector("#profile-name").addEventListener("input", updateProfilePreview);
document.querySelector("#open-profile-camera").addEventListener("click", openProfileCamera);
document.querySelector("#close-profile-camera").addEventListener("click", () => profileCameraDialog.close());
profileCameraDialog.addEventListener("close", stopProfileCamera);
profileCaptureButton.addEventListener("click", captureProfilePhoto);
document.querySelector("#skip-profile-photo").addEventListener("click", () => {
  pendingProfilePhoto = null;
  skipProfilePhoto = true;
  updateProfilePreview();
});

document.querySelector("#profile-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = document.querySelector("#profile-name").value.trim();
  if (!name) return;
  if (!pendingProfilePhoto && !skipProfilePhoto) {
    showToast("Take a profile photo or choose initials to continue.");
    return;
  }
  if (pendingProfileRole === "host") {
    eventConfig.host = name;
    saveEventConfig();
  }
  saveCurrentGuest(name, pendingProfileRole);
  saveCurrentProfilePhoto(pendingProfilePhoto);
  guestRegistrationComplete = false;
  onboardingScreen.hidden = true;
  document.body.classList.remove("onboarding-open");
  updateEventView();
  updateShotCount();
  renderStickerBoard();
  showToast(`Welcome, ${name}.`);
  void refreshEventPhotos();
  void registerCurrentGuest().catch(reportGuestRegistrationError);
});
document.querySelector("#change-name").addEventListener("click", () => {
  showProfileStage(currentProfileRole, currentGuest, currentProfilePhoto, !currentProfilePhoto);
});

document.querySelector("#open-camera").addEventListener("click", openCamera);
document.querySelector("#start-capturing").addEventListener("click", openCamera);
document.querySelector("#close-camera").addEventListener("click", () => cameraDialog.close());
cameraSwitchButton.addEventListener("click", switchCamera);
cameraDialog.addEventListener("close", stopCamera);
captureButton.addEventListener("click", async () => {
  if (!cameraVideo.videoWidth || !cameraVideo.videoHeight) {
    document.querySelector("#camera-message").textContent = "Your camera is still getting ready. Hold on a moment and try again.";
    return;
  }
  const canvas = document.createElement("canvas");
  const scale = Math.min(
    1,
    MAX_CAPTURE_DIMENSION / Math.max(cameraVideo.videoWidth, cameraVideo.videoHeight),
  );
  canvas.width = Math.round(cameraVideo.videoWidth * scale);
  canvas.height = Math.round(cameraVideo.videoHeight * scale);
  const context = canvas.getContext("2d");
  if (!context) {
    showToast("This camera could not capture a photo. Please try again.");
    return;
  }
  context.drawImage(cameraVideo, 0, 0, canvas.width, canvas.height);
  captureButton.disabled = true;
  document.querySelector("#camera-message").textContent = "Saving your moment to the shared album…";
  try {
    await addPhoto(canvas.toDataURL("image/jpeg", 0.82));
    cameraDialog.close();
  } catch (error) {
    console.error("Could not save the camera photo to the shared album.", error);
    showToast(error instanceof TypeError
      ? "Your photo could not be saved. Check your connection and try again."
      : error.message || "Your photo could not be saved. Please try again.");
    document.querySelector("#camera-message").textContent = "Your photo wasn't saved. Check your connection and try again.";
    captureButton.disabled = false;
    void refreshEventPhotos(false);
  }
});

document.querySelector("#finish-roll").addEventListener("click", finishRoll);
document.querySelector("#guest-message").addEventListener("input", (event) => {
  document.querySelector("#message-count").textContent = `${event.currentTarget.value.length} / 280`;
});
document.querySelector("#message-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const field = document.querySelector("#guest-message");
  const message = field.value.trim();
  if (!message) {
    showToast("Write a little note before sharing it.");
    return;
  }
  messages.push({ name: currentGuest, text: message });
  const card = document.createElement("article");
  card.className = "message-card";
  const author = document.createElement("strong");
  author.textContent = currentGuest;
  const content = document.createElement("p");
  content.textContent = message;
  card.append(author, content);
  document.querySelector("#message-list").prepend(card);
  field.value = "";
  document.querySelector("#message-count").textContent = "0 / 280";
  showToast("Your note is tucked into the album.");
});

gallery.addEventListener("click", (event) => {
  const downloadButton = event.target.closest(".photo-download");
  if (downloadButton) {
    void downloadPhotoJpeg(downloadButton.closest(".photo-card"), downloadButton);
    return;
  }
  const deleteButton = event.target.closest(".photo-delete");
  if (deleteButton) {
    deletePhoto(deleteButton.closest(".photo-card"));
    return;
  }
  const selectButton = event.target.closest(".photo-select");
  if (selectButton) {
    const card = selectButton.closest(".photo-card");
    const id = card.dataset.photoId;
    if (selectedPhotos.has(id)) selectedPhotos.delete(id);
    else if (selectedPhotos.size < 10) selectedPhotos.add(id);
    else {
      showToast("A collage can hold up to ten photos.");
      return;
    }
    updateSelection();
    return;
  }
  const card = event.target.closest(".photo-card");
  if (card && event.target.closest(".photo-heart")) {
    const heart = event.target.closest(".photo-heart");
    const liked = heart.textContent === "♥";
    heart.textContent = liked ? "♡" : "♥";
    heart.style.color = liked ? "" : "#f3d4c3";
  }
});

document.querySelector("#make-collage").addEventListener("click", () => {
  collageDialog.showModal();
  renderCollage();
});
document.querySelector("#close-collage").addEventListener("click", () => collageDialog.close());
document.querySelector("#collage-note").addEventListener("input", renderCollage);
document.querySelector("#save-collage").addEventListener("click", () => { void saveCollageJpeg(); });
window.addEventListener("resize", renderStickerBackdrop);

document.querySelectorAll('input[name="when"]').forEach((radio) => {
  if (radio.value === "today") radio.addEventListener("change", () => { document.querySelector("#event-date").value = todayISO; });
});

updateEventView();
updateShotCount();
updatePhotoCount();
beginOnboarding();
renderStickerBoard();
ensureCurrentGuestId();
void refreshEventPhotos();
void refreshEventGuests({ notify: false });
void refreshEventStickers({ notify: false });
if (currentGuest) void registerCurrentGuest().catch(reportGuestRegistrationError);
window.setInterval(() => {
  updateEventView();
  renderStickerBoard();
  if (document.visibilityState === "visible") {
    void refreshEventPhotos(false);
    void refreshEventGuests();
    void refreshEventStickers({ notify: false });
    if (currentGuest && !guestRegistrationComplete) {
      void registerCurrentGuest().catch(reportGuestRegistrationError);
    }
  }
}, 12000);
