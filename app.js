const MAX_SHOTS = 10;
const EVENT_STORAGE_KEY = "kodaki-event";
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
};

const toast = document.querySelector("#toast");
const gallery = document.querySelector("#gallery");
const cameraDialog = document.querySelector("#camera-dialog");
const cameraVideo = document.querySelector("#camera-video");
const cameraView = document.querySelector("#camera-view");
const cameraPlaceholder = document.querySelector("#camera-placeholder");
const captureButton = document.querySelector("#capture-photo");
const collageDialog = document.querySelector("#collage-dialog");
const inviteDialog = document.querySelector("#invite-dialog");
let toastTimer;
let cameraStream = null;
let eventConfig = loadEventConfig();
let shotsTaken = 0;
let rollFinished = false;
let selectedPhotos = new Set();
let messages = [];
let currentGuest = getCurrentGuest();
let namePromptDismissed = false;

function createId() {
  return window.crypto && typeof window.crypto.randomUUID === "function"
    ? window.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2800);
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

function getCurrentGuest() {
  try {
    return sessionStorage.getItem(getGuestStorageKey()) || "";
  } catch (error) {
    console.error("Could not read the saved guest name.", error);
    return "";
  }
}

function saveCurrentGuest(name) {
  currentGuest = name;
  try {
    sessionStorage.setItem(getGuestStorageKey(), name);
  } catch (error) {
    console.error("Could not save the guest name for this session.", error);
  }
}

function eventStart() {
  return new Date(eventConfig.startAt || `${eventConfig.date}T${eventConfig.time}:00`);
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

function updateEventView() {
  const locked = eventStart().getTime() > Date.now();
  document.querySelector("#event-lock").hidden = !locked;
  document.querySelector("#event-content").hidden = locked;
  if (locked) {
    document.querySelector("#lock-title").textContent = `${eventConfig.title}\nhasn't started yet.`;
    document.querySelector("#lock-description").textContent = "The camera opens when the event begins. Come back then to leave your little memories.";
    document.querySelector("#lock-date").textContent = formatEventDate();
    document.querySelector("#lock-host").textContent = `A little gathering hosted by ${eventConfig.host}`;
    document.querySelector("#name-dialog").close();
    return;
  }

  document.querySelector("#event-title").textContent = eventConfig.title;
  document.querySelector("#event-date-label").textContent = eventStart().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: eventConfig.timeZone }).toUpperCase();
  document.querySelector("#host-name").textContent = eventConfig.host;
  document.querySelector("#host-initial").textContent = eventConfig.host.trim().charAt(0).toUpperCase() || "K";
  document.querySelector("#footer-host").textContent = `A little album hosted by ${eventConfig.host}`;
  document.querySelector("#art-time").textContent = eventStart().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone: eventConfig.timeZone });
  document.querySelector("#join-strip").hidden = !currentGuest;
  document.querySelector("#welcome-name").textContent = currentGuest ? `Welcome, ${currentGuest}.` : "Welcome to the gathering.";
  document.querySelector("#guest-count").textContent = currentGuest ? "You're here" : "Come on in";
  document.querySelector("#open-camera").disabled = shotsTaken >= MAX_SHOTS || rollFinished;
  document.querySelector("#finish-panel").hidden = !currentGuest || shotsTaken === 0 || rollFinished;
  if (currentGuest && !document.querySelector("#name-dialog").open) {
    document.querySelector("#name-dialog").close();
  } else if (!currentGuest && !namePromptDismissed && !document.querySelector("#name-dialog").open) {
    document.querySelector("#name-dialog").showModal();
  }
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
  document.querySelector("#photo-count").textContent = gallery.querySelectorAll(".photo-card").length;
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

function addPhoto(source) {
  if (!currentGuest) {
    document.querySelector("#name-dialog").showModal();
    return;
  }
  if (shotsTaken >= MAX_SHOTS || rollFinished) {
    showToast("Your camera roll is finished.");
    return;
  }
  shotsTaken += 1;
  const id = `mine-${createId()}`;
  const card = document.createElement("article");
  card.className = "photo-card";
  card.dataset.photoId = id;
  card.dataset.mine = "true";

  const image = document.createElement("img");
  image.src = source;
  image.alt = `A photo taken by ${currentGuest}`;
  image.loading = "lazy";

  const select = document.createElement("button");
  select.className = "photo-select";
  select.type = "button";
  select.setAttribute("aria-label", `Select your photo for collage`);
  select.setAttribute("aria-pressed", "false");

  const remove = document.createElement("button");
  remove.className = "photo-delete";
  remove.type = "button";
  remove.setAttribute("aria-label", "Delete this photo");
  remove.title = "Delete photo";
  remove.textContent = "×";

  const caption = document.createElement("div");
  caption.className = "photo-caption";
  const avatar = document.createElement("span");
  avatar.className = "caption-avatar avatar-mina";
  avatar.textContent = currentGuest.trim().charAt(0).toUpperCase();
  const byline = document.createElement("span");
  const owner = document.createElement("strong");
  owner.textContent = currentGuest;
  const time = document.createElement("small");
  time.textContent = "just now";
  byline.append(owner, time);
  caption.append(avatar, byline);

  card.append(image, select, remove, caption);
  gallery.prepend(card);
  updateShotCount();
  updatePhotoCount();
  showToast("Your moment is in the shared album.");
  if (shotsTaken === MAX_SHOTS) finishRoll();
}

function deletePhoto(card) {
  const id = card.dataset.photoId;
  selectedPhotos.delete(id);
  card.remove();
  updatePhotoCount();
  updateSelection();
  showToast("Photo deleted. That camera exposure is still used.");
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  cameraVideo.srcObject = null;
  cameraView.classList.remove("is-live");
  captureButton.disabled = true;
}

async function openCamera() {
  if (!currentGuest) {
    document.querySelector("#name-dialog").showModal();
    return;
  }
  if (shotsTaken >= MAX_SHOTS || rollFinished) {
    showToast("Your camera roll is finished.");
    return;
  }
  cameraDialog.showModal();
  cameraPlaceholder.hidden = false;
  captureButton.disabled = true;
  document.querySelector("#camera-message").textContent = "Kodaki only takes photos with your camera. No uploads, just moments.";
  document.querySelector("#camera-hint").textContent = "Camera access required";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    document.querySelector("#camera-message").textContent = "Camera access needs a secure connection (HTTPS). Open this event over HTTPS and allow camera access.";
    return;
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    cameraVideo.srcObject = cameraStream;
    cameraView.classList.add("is-live");
    cameraPlaceholder.hidden = true;
    await cameraVideo.play();
    captureButton.disabled = false;
    document.querySelector("#camera-hint").textContent = "Your camera is ready";
  } catch (error) {
    stopCamera();
    document.querySelector("#camera-message").textContent = "Camera access is required to take a Kodaki photo. Check your browser permissions and try again.";
    document.querySelector("#camera-hint").textContent = "No photo-library uploads";
    console.error("Could not start the event camera.", error);
  }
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

document.querySelector("#manage-event").addEventListener("click", () => {
  document.querySelector("#event-name").value = eventConfig.title;
  document.querySelector("#host-input").value = eventConfig.host;
  document.querySelector("#event-date").value = eventConfig.date;
  document.querySelector("#event-time").value = eventConfig.time;
  document.querySelector(`input[name="when"][value="${eventConfig.date === todayISO ? "today" : "scheduled"}"]`).checked = true;
  document.querySelector("#event-datetime").hidden = eventConfig.date === todayISO;
  document.querySelector("#setup-dialog").showModal();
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
  const scheduled = form.get("when") === "scheduled";
  const date = scheduled ? String(form.get("date")) : todayISO;
  const time = scheduled ? String(form.get("time")) : "00:00";
  if (!date || !time || Number.isNaN(new Date(`${date}T${time}:00`).getTime())) {
    showToast("Choose a valid date and start time.");
    return;
  }
  eventConfig = {
    id: createId(),
    title: String(form.get("title")).trim(),
    host: String(form.get("host")).trim(),
    date,
    time,
    startAt: new Date(`${date}T${time}:00`).toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  currentGuest = "";
  namePromptDismissed = false;
  shotsTaken = 0;
  rollFinished = false;
  messages = [];
  gallery.querySelectorAll('.photo-card[data-mine="true"]').forEach((card) => card.remove());
  selectedPhotos.clear();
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
  showToast("Your event is ready to share.");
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

document.querySelector("#name-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = document.querySelector("#guest-name").value.trim();
  if (!name) return;
  saveCurrentGuest(name);
  namePromptDismissed = false;
  document.querySelector("#name-dialog").close();
  updateEventView();
  updateShotCount();
});
document.querySelector("#close-name").addEventListener("click", () => {
  namePromptDismissed = true;
  document.querySelector("#name-dialog").close();
});
document.querySelector("#change-name").addEventListener("click", () => {
  document.querySelector("#guest-name").value = currentGuest;
  document.querySelector("#name-dialog").showModal();
});

document.querySelector("#open-camera").addEventListener("click", openCamera);
document.querySelector("#close-camera").addEventListener("click", () => cameraDialog.close());
cameraDialog.addEventListener("close", stopCamera);
captureButton.addEventListener("click", () => {
  if (!cameraVideo.videoWidth || !cameraVideo.videoHeight) {
    document.querySelector("#camera-message").textContent = "Your camera is still getting ready. Hold on a moment and try again.";
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = cameraVideo.videoWidth;
  canvas.height = cameraVideo.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    showToast("This camera could not capture a photo. Please try again.");
    return;
  }
  context.drawImage(cameraVideo, 0, 0);
  addPhoto(canvas.toDataURL("image/jpeg", 0.9));
  cameraDialog.close();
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
document.querySelector("#save-collage").addEventListener("click", () => window.print());

document.querySelectorAll('input[name="when"]').forEach((radio) => {
  if (radio.value === "today") radio.addEventListener("change", () => { document.querySelector("#event-date").value = todayISO; });
});

updateEventView();
updateShotCount();
updatePhotoCount();
window.setInterval(updateEventView, 15000);
