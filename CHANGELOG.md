# Changelog

All notable changes to the projektXD Thunderbird add-on are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/), and this
project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [2.3.7] — 2026-12-10

Requirements: Thunderbird **140 ESR or newer** · Manifest V3

### Build

- **The build checks the XPI with Thunderbird's webext-linter** (issue 7).
  `npx grunt` runs the linter on the new XPI; any finding fails the build. It
  needs a local clone (`WEBEXT_LINTER_PATH`, in the environment or in
  `.kyklos/.env`) and is skipped without one.

### Fixed

- **projektXD and another web application on the same host no longer
  interfere** (e.g. FindNow under `https://host/findnow/`, see FindNow issue
  #45). The projektXD tab, the page API (`window.projektxd_tb`), the tab icon
  and the automatic sign-in are bound to the directory of the configured URL
  (`https://host/`, `https://host/projektxd/`, `https://host/apps/projektxd/`,
  ...) instead of the whole host. Before, both add-ons injected their scripts
  into each other's tabs and their favicon scripts kept replacing each other's
  icon.
- **Creating a ticket while signed out no longer loses the email** (issue 11).
  The first ticket of the day did nothing: the projektXD tab loaded signed out
  and the add-on signed in only afterwards, so the email went to the sign-in
  page or was dropped by the reload after the sign-in. The add-on now keeps the
  email for up to 5 minutes and hands it over once projektXD is signed in and
  ready — after the automatic sign-in, or after signing in by hand. It signs in
  before opening (or reloading) the projektXD tab.
- **A projektXD tab restored at Thunderbird start receives emails again.** It
  loaded before the add-on's page scripts were active, so it had no
  `window.projektxd_tb` and the ticket button did nothing until the tab was
  reloaded by hand. The add-on now signs in (if auto-login is on) and reloads
  that tab once at start-up.
- **A URL that names a page works again.** With a URL such as
  `https://host/projekte/index.html`, sign-in, re-authentication and the ticket
  hand-over called `.../index.html/backend/main/...` and failed. The backend is
  now addressed from the instance directory.
- **The projektXD tab icon can no longer freeze a tab** (issue 10). If another
  add-on also sets the icon of the same page (e.g. an older FindNow add-on on
  the same host), projektXD leaves that icon alone instead of replacing it
  again and again. Before, the two add-ons could replace each other's icon
  endlessly, so the tab hung at full CPU load and showed the wrong icon.
  Replacing the icon is also rate-limited.

## [2.3.6] — 2026-12-03

Requirements: Thunderbird **140 ESR or newer** · Manifest V3

### Fixed

- **projektXD and other apps on the same host no longer interfere.** If
  projektXD shares a host with another application (e.g. `/projektxd/` and
  `/findnow/`), the add-on now matches tabs by the directory of the configured
  URL instead of the host alone. Auto-login, the page bridge and the favicon are
  applied only to the projektXD tab.
- **Creating a ticket no longer sends the email when sign-in fails.** The add-on
  shows the sign-in notice and stops, instead of opening a "New ticket" dialog
  on the signed-out page that could not be saved.

### Changed

- The XPI build is now byte-reproducible: rebuilding the same source yields the
  same SHA-256 checksum.

## [2.3.4] — 2026-11-04

Requirements: Thunderbird **140 ESR or newer** · Manifest V3

### Changed

- **Creating a ticket from an email now requires your explicit consent.** A new
  settings card, **Email transfer to projektXD**, states what is sent (the
  complete displayed email as raw data, including attachments, plus subject,
  sender, date and message ID), when (only when you click **Create projektXD
  ticket**, and only that email), to whom (only your configured projektXD
  instance, shown by host name) and how it is used. The transfer is **off by
  default**, also for existing installations after the update: until you allow
  it, the ticket button sends nothing, shows a notice and opens the settings.
  You can withdraw the consent at any time.
- **Changing the instance URL now asks first.** If a username, password,
  automatic sign-in or the email-transfer consent is stored, a dialog shows the
  previous and the new address. Continuing resets these settings and revokes the
  add-on's access to the previous address; cancelling keeps everything as it
  was. Without stored data, the new URL is saved directly.
- **No upper Thunderbird version limit.** The add-on no longer declares a
  maximum supported Thunderbird version (requested by the ATN review), so it
  keeps working on new releases.

### Security

- **The settings now explain how sign-in credentials are handled.** Username and
  password for automatic sign-in are stored locally in your Thunderbird profile
  and are sent only to your configured projektXD instance, solely to sign in.

### Fixed

- The password field no longer shows placeholder dots when no password is
  stored.
- If signing in to projektXD fails, **Create projektXD ticket** no longer hands
  the email to the signed-out page. You only get the notice to sign in and try
  again, instead of a "New ticket" dialog that cannot be saved.

### Build

- **The add-on package is now built reproducibly.** Every file in the XPI gets a
  fixed timestamp and fixed permissions, so building the same source again
  (also from the source archive submitted for review) yields a byte-identical
  file with the same checksum.

## [2.3.3] — 2026-10-13

Requirements: Thunderbird **140 ESR or newer** (now also compatible with **153
ESR**) · Manifest V3

### Fixed

- **Configuring the add-on no longer redirects the settings page to projektXD.**
  A follow-up to 2.3.2: the spaces-toolbar button owns a single tab, and
  updating that button's URL on every saved change navigated the very settings
  tab you were filling in. The button now points at a fixed internal launcher
  that decides — at click time — whether to open the configured instance or the
  settings page, so clicking **Activate** or flipping **Sign in automatically**
  no longer jumps away.
- **Changing the instance URL now takes effect without restarting Thunderbird.**
  A projektXD tab left open on the old address is moved to the new URL as soon as
  you save, and the spaces icon always opens the current URL.

### Security

- **The instance URL must now be `https://`.** Credentials and session data are
  never sent over an unencrypted connection: `http://` (and `ws://`/`ftp://`)
  addresses are rejected in the settings, and the add-on refuses to contact a
  non-https endpoint even if one was stored by an older version.

### Changed

- **Compatible with Thunderbird 153 ESR.** The supported range is now
  Thunderbird 140 ESR through 153 ESR.
- **Host access is requested only for the instance you configure, on demand.**
  Instead of broad access to all websites granted at install, the add-on now
  declares host access as an *optional* permission and asks only for your
  configured projektXD host (e.g. `https://portal.example.com/*`) when you turn
  on sign-in. The install-time permission prompt is correspondingly smaller.

### Removed

- **Trimmed the package.** Dropped the unused `activeTab` permission and three
  unused image files, keeping the add-on's permissions and download size to the
  minimum it actually needs.

## [2.3.2] — 2026-08-14

Requirements: Thunderbird **140 ESR** or newer · Manifest V3

### Fixed

- **Setting up the add-on no longer redirects you away from the settings page.**
  Clicking **Activate** or flipping the **Sign in automatically** toggle used to
  jump straight to the projektXD instance, because every saved change promoted
  the open options tab to the instance URL. That promotion is gone — the
  settings page now stays put while you configure it. (#5)
- **The spaces-toolbar icon opens projektXD instead of the settings page — no
  Thunderbird restart required.** The spaces button owns a single tab and
  *switches to* it on click, so the first (unconfigured) click made the settings
  page "sticky". The button is now kept in sync with the configured instance URL
  as soon as setup is complete, so closing the settings page and clicking the
  icon opens the projektXD instance right away. (#5)

### Changed

- **The separate "Activate" button is no longer needed for the normal setup
  flow.** Turning on **Sign in automatically** now requests the required host
  access to the projektXD URL directly, inside that click; the **Activate**
  button remains as a manual fallback. On Manifest V3 host access is an
  *optional* permission that Thunderbird must grant via a prompt — it cannot be
  granted silently, so a one-time confirmation still appears.

## [2.2.1] — 2026-08-10

Requirements: Thunderbird **140 ESR** or newer · Manifest V3

### Changed

- **Renamed the add-on to "projektXD Connector".** The display name
  (`extensionName`) is updated in both the `en_US` and `de` locales. Brand text
  is normalized from `ProjektXD` to the correct `projektXD` casing across UI
  strings, docs and log output — TypeScript class/type identifiers keep
  PascalCase by language convention.
- **New logo and full icon set.** Replaced the single 120×120 PNG with a
  scalable SVG source (`projektXD.svg`) plus rendered PNGs at 16 / 24 / 32 / 48 /
  64 / 96 / 128 px. The manifest icons are now size-keyed (16–128), and the
  toolbar and message-display buttons ship 16 / 24 / 32 px icons for standard
  and HiDPI displays.

## [2.2.0] — 2026-08-06

Requirements: Thunderbird **140 ESR** or newer · Manifest V3

### Changed

- **EML → Thunderbird now opens the email read-only instead of a compose
  window** (bridge API **v1.1.0**). The old flow imported the EML into the
  Drafts folder and opened a compose window seeded with the original message's
  headers, producing a nonsensical "reply" addressed to the original
  sender/recipient. The add-on now hands the EML to `messageDisplay.open` as a
  file, so it opens read-only in a new message tab — exactly as if opened from
  disk. The user decides for themselves whether to just read it or use
  Thunderbird's native Reply / Reply-All / Forward buttons, which fill all
  fields correctly.
- New bridge method **`openMessage(emlBlob)`** replaces `openCompose`.
  `openCompose(emlBlob)` is kept as a **deprecated alias** with the same
  read-only behavior and logs a one-time console warning; it will be removed in
  a future major version once the projektXD page has migrated.

### Removed

- Dropped the now-unused `messagesImport`, `accountsRead` and `compose`
  permissions — the read-only open needs only `messagesRead`. Removed the
  `ComposeDraft` class (Drafts-folder search + import + `compose.beginNew`).

## [2.1.1] — 2026-08-06

Requirements: Thunderbird **140 ESR** or newer · Manifest V3

### Fixed

- **Sending an email from projektXD to Thunderbird failed** with
  *"Incorrect argument types for messages.import."* The `openCompose` bridge
  path passed the whole `MailFolder` object to `messages.import`, but the
  Thunderbird API (mandatory for Manifest V3) expects a `MailFolderId` string.
  `ComposeDraft.openFromEml` now passes the Drafts folder's `id`. Verified
  end-to-end in Thunderbird 140.11.1 ESR: the EML is imported into the Drafts
  folder and the compose window opens.

## [2.1.0] — 2026-08-05

Requirements: Thunderbird **140 ESR** or newer · Manifest V3

### Added

- **Browser bridge `window.projektxd_tb`** (bridge API **v1.0.0**) — lets the
  projektXD web app talk to Thunderbird when it runs inside the add-on
  (injected only on the configured projektXD origin). See
  [`doc/browser-api.md`](doc/browser-api.md) for the full contract.
  - `openCompose(emlBlob)` — open a Thunderbird compose window pre-filled from
    an EML (imported as a draft in the account's Drafts folder).
  - `registerOnEmail(cb)` / `unregisterOnEmail()` — receive an opened email
    (raw EML + `subject`/`from`/`date`/`messageId`) for ticket creation.
- **"Als projektXD-Ticket" button** in an opened email's header toolbar
  (`message_display_action`): reads the email, switches to the projektXD tab
  (signing in first if needed) and hands the email to the web app.
- **Auto-login on Thunderbird startup**: if the projektXD tab is restored from
  the previous session, the add-on now signs in automatically — no need to
  close and reopen the tab.
- **Toolbar button visible in every space**: the projektXD button now stays in
  the toolbar across all tabs (mail, calendar, the projektXD web tab, …),
  not just the mail space.

### Changed

- New permissions required by the mail integration: `messagesRead`,
  `messagesImport`, `accountsRead`, `compose`, `notifications`.

### Notes

- Verified end-to-end in Thunderbird 140.11.1 ESR against the projektXD demo
  instance: add-on load, auto-login, all-spaces button, bridge injection and the
  ticket flow. Two Thunderbird-140 API mismatches surfaced during testing and
  were fixed before release: displayed-message lookup now uses
  `messageDisplay.getDisplayedMessages`, and the Drafts folder is located via
  `MailFolder.specialUse` (the older `type` field was removed in TB 121+).

## [2.0.0] — 2025

### Added

- Thunderbird 140 ESR support (Manifest V3) and the automatic-login flow:
  open the projektXD instance from the toolbar, reuse an existing tab, and
  silently re-authenticate with the stored credentials when the session has
  expired.

[2.2.1]: https://git.pegenau.de/pkg/projektxd_tbplugin
[2.2.0]: https://git.pegenau.de/pkg/projektxd_tbplugin
[2.1.1]: https://git.pegenau.de/pkg/projektxd_tbplugin
[2.1.0]: https://git.pegenau.de/pkg/projektxd_tbplugin
[2.0.0]: https://git.pegenau.de/pkg/projektxd_tbplugin
