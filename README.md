# Kodaki

A phone-first event photo album with a soft, disposable-camera feel.

## Features

- Hosts can set an event for today or choose a future date and time.
- Before the event starts, guests see a save-the-date screen; access opens at the scheduled time.
- Invitations can be shared as a URL or a downloadable QR code.
- Guests enter their name and take up to 10 photos using the camera only. Photo-library uploads are not offered.
- Guests can delete their own photos. Deleting a photo does not restore that camera exposure.
- After taking their photos, guests can finish their roll and leave a message.
- Guests can select 2–10 gallery photos to make a captioned collage.

## Preview locally

Open `index.html` in a modern browser. Camera access requires a secure context: use `https://` when deployed, or `http://localhost` for local testing. The QR-code library is loaded from cdnjs.

## Deploy the prototype with GitHub Pages

1. Create a GitHub repository and add `index.html`, `styles.css`, `app.js`, and this `README.md`.
2. Push the files to the repository's `main` branch.
3. Open the repository's **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**.
5. Select the `main` branch and the `/(root)` folder, then save.
6. Wait for GitHub Pages to publish the site. Open the `https://<your-user>.github.io/<repository>/` address shown in Pages.
7. Test on a phone, allow camera access, create an event, then try the invitation link and QR code. A secure HTTPS page is required for camera access.

## Prototype limitation

This is a front-end prototype, not a multi-device shared album. Event settings are saved in the host's browser; guest photos and messages exist only in the current page session, and the sample gallery is illustrative. A production launch needs a backend for shared event records, photo storage, messages, and access rules. The event date in an invite link is displayed and scheduled in the host's time zone.
