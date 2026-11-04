# projektXD add-on × Kyklos

The release test pass and the release itself for the projektXD Thunderbird
add-on, as data. Kyklos runs them as ordered, gated checklists, records evidence,
and applies a release gate. Two run manifests, so pass `--manifest`:

| Manifest | Root playbook | Use |
|---|---|---|
| `projektxd.run.json` | `projektxd.release-test@1.1.0` | test the current state (development) |
| `projektxd-release.run.json` | `projektxd.release@1.0.0` | release a new version to ATN |

- **Automated checks** (`shell`): type-check, stoa gate, grunt build, packaged
  manifest, XPI checksum, Thunderbird's webext-linter (API schemas + ATN review
  policies), Mozilla's addons-linter (upload validator), Thunderbird test
  container (start, restart, mount, copy the XPI in), and two throwaway
  compatibility containers: the minimum (`TB_MIN_URL`, port 8081) and the latest
  Thunderbird (`TB_LATEST_URL`, port 8082).
- **Agent checks** (`tb.*`, `manual` adapter): the test pass in Thunderbird via
  noVNC, **executed by Claude** with browser automation. Claude saves one
  screenshot per check to `${EVIDENCE_DIR}` and confirms the check as
  `claude (browser automation)` with a note naming the screenshot.
- **Human review** (`tb.human-review`, critical): the operator reviews the
  screenshots and notes and confirms. Kyklos counts an agent's "it passed" as an
  `llm_assertion` only, so the release gate stays closed until a human has
  confirmed this last step. Claude never confirms it.

Instance credentials are **never** given to Kyklos, and Claude never types a
password: in `tb.autologin-grant` the operator types it and hands back.

## Layout

```
.kyklos/
  definitions/
    checklist/projektxd.addon-verify/1.1.0.json   # the ordered checks (1.0.0 kept for old records)
    procedure/projektxd-addon-verify/1.1.0.json   # pins the checklist
    playbook/projektxd.release-test/1.1.0.json    # the test playbook
    checklist|procedure/projektxd*.release-{prepare,publish}  # release steps
    playbook/projektxd.release/1.0.0.json         # the release playbook (nests release-test)
  projektxd.run.json                              # test run: project + target + root + shell allow-list
  projektxd-release.run.json                      # release run: same, root = projektxd.release
  stoa-gate.sh                                    # stoa wrapper: exit 1 on any finding
  check-manifest.mjs                              # dist/manifest.json sanity check
  webext-lint-gate.sh                             # webext-linter wrapper: exit 1 on errors, 2 on tool failure
  lint-gate.mjs                                   # addons-linter wrapper: exit 1 on errors
  compat-container.sh                             # build + start a Thunderbird container of a given version
  release-check.mjs                               # release pre-checks (read-only)
  release-freeze.sh / release-source.sh /
  release-source-verify.sh / release-tag.sh       # release publication steps
  .env.example                                    # non-secret ${VAR} values (copy to .env)
  confirmations.example.json                      # agent confirmations + operator review (example)
```

Commit `definitions/`, the scripts, `projektxd.run.json`, `.env.example` and
`confirmations.example.json`. `records/`, `evidence/`, `webext-linter-cache/`, `.env` and `confirmations.json`
stay out of git.

## Setup

1. Install the CLI once (`npm link` in the kyklos repo) and make sure `stoa` is
   on the `PATH`.
2. `npm install` in the project (brings `addons-linter`), then
   `cp .kyklos/.env.example .kyklos/.env` and set `PROJECT_PATH`,
   `ADDON_VERSION` (must match `package.json`), `INSTANCE_USER` and
   `WEBEXT_LINTER_PATH`.
3. Clone the webext-linter once and install it:
   `git clone https://github.com/thunderbird/webext-linter.git && (cd webext-linter && npm install)`.
4. The Docker test image must exist (`docker compose build`) and the external
   volume `findnow_tbplugin_thunderbirddata` must be present.

## Run

From the project root:

```bash
kyklos dry-run --manifest .kyklos/projektxd.run.json   # simulate everything, touches nothing
```

The agent test pass:

1. `kyklos run --manifest .kyklos/projektxd.run.json` — automated checks; halts at the first `tb.*` step.
2. Claude performs the `tb.*` steps in Thunderbird (noVNC) and stores the
   screenshots in `${EVIDENCE_DIR}`.
3. Claude records its confirmations:
   `kyklos run --manifest .kyklos/projektxd.run.json --confirm .kyklos/confirmations.json` (a `checkId -> {confirmedBy,
   note}` map, see `confirmations.example.json`, **without** `tb.human-review`).
4. The operator reviews the evidence and releases:
   `kyklos play --manifest .kyklos/projektxd.run.json --lang de` — the confirmed steps pass without asking; only
   `tb.human-review` is asked. Finish when you see `cycle: passed  gate: approve`.

Every run re-executes the automated checks, including the container restart;
after step 2 that only resets the test container, which is fine.

## Release

The release playbook tests the XPI **with the new version** and then ships
exactly that file — there is no second test after the release build. Each
`kyklos run` rebuilds the XPI, but the build is byte-reproducible (fixed entry
timestamps and permissions in `Gruntfile.js`), so every rebuild of the same
commit has the same SHA-256 as the tested one.

```
projektxd.release@1.0.0
 ├─ projektxd-release-prepare   read-only: clean main, version in package.json =
 │                              manifest = ADDON_VERSION, CHANGELOG section, tag
 │                              free and higher than all tags, TB_LATEST_URL current
 ├─ projektxd.release-test@1.1.0   the full test pass incl. human review
 └─ projektxd-release-publish
      release.freeze           tested XPI -> release/<v>/ + SHA-256 + release notes
      release.source-archive   ATN source zip: project (with package-lock.json) +
                               mozilla-webext-types + BUILD.md
      release.source-rebuild   rebuild from that zip (npm ci) == frozen XPI
      release.tag              annotated tag v<v>, local only
      release.push             operator: push main + tag
      release.atn-upload       operator: upload XPI + source, notes, whiteboard
      release.atn-smoke        after approval: install from ATN, smoke test (Claude)
```

Steps:

1. Release commit on `main`: bump `package.json` and `assets/manifest.json`, add
   the `CHANGELOG.md` section, commit `chore(release): x.y.z`.
2. Set `ADDON_VERSION=x.y.z` in `.kyklos/.env`.
3. `kyklos run --manifest .kyklos/projektxd-release.run.json` — prepare + build +
   automated checks; then the agent pass and confirmations as above (with
   `--manifest .kyklos/projektxd-release.run.json`); the operator confirms
   `tb.human-review`, then publish runs up to the operator steps.
4. The operator pushes, uploads, and later reports the ATN approval for the smoke test.

Notes:

- Reproducible source build: `package-lock.json` is committed (the former
  `.npmrc` with `package-lock=false` is gone — without a lock, `npm install`
  resolved newer webpack output and the rebuilt XPI differed). The source
  archive carries it, BUILD.md uses `npm ci` and states the XPI's SHA-256, and
  `release.source-rebuild` requires the rebuild to be byte-identical to the
  frozen XPI (on a mismatch it diffs the unpacked files to show whether content
  or only archive metadata differs). The XPI itself is packed reproducibly:
  every entry gets a fixed timestamp (`SOURCE_DATE_EPOCH` overrides it) and
  fixed permissions, so the umask, time zone and build time do not matter; a
  different Node.js version may still change the compressed bytes (zlib).
- `release/` is gitignored; a frozen version is never overwritten with a
  different XPI.
- Re-running is safe: freeze and tag accept their own earlier result (same XPI,
  tag on HEAD), `release.tag-free` accepts a tag that already points at HEAD.

## What the agent pass covers

Settings disclosure and consent, unconfigured state, spaces button, ticket flow
(blocked without consent, delivered, delivered with the projektXD tab closed),
auto-login on open, silent re-auth on tab switch, failed login, `openMessage`
from the page, URL change (cancel, confirm, no dialog, permission revoked), the
installed XPI across a Thunderbird restart (settings kept, restored tab signs in),
upgrade from a version without the consent key, and Thunderbird 140 ESR / latest.

## Notes

- `build.grunt` recreates `dist/`, which leaves the container's bind mount
  stale; `env.container-restart` fixes that before the manual pass.
- Thunderbird caches an add-on's locale strings per version: text changes in
  `_locales` only show up after a version bump.
- Do not name a `.env` variable `USER`: the CLI copies `.env` into the process
  environment, so it would override the system `$USER` for every shell check.
- The compatibility containers use a fresh profile each run (no mail account;
  cancel the account setup). The first run per Thunderbird version downloads and
  builds an image; later runs hit the docker cache. Clean up with
  `docker rm -f -v projektxd_tb_min projektxd_tb_latest`.
- `tb.restart-session` installs the XPI permanently into the test profile;
  `tb.migration` removes it again at the end so the next run starts clean.
- `build.webext-lint` is the primary lint gate. It downloads Thunderbird's API
  schemas (refreshed daily) into `.kyklos/webext-linter-cache/`, so it needs the
  network once a day; without it the check fails (exit 2) rather than passing.
  It reviews a temporary copy of the XPI, because the linter extracts next to
  its input. Its review items for the human ATN reviewer are not findings and
  only show in the text report (`node verify.js <xpi>`).
- `build.addons-lint` fails on linter errors only. Thunderbird-only APIs and the
  `messagesRead` permission are reported by the (Firefox) linter as warnings and
  are expected; any other warning is printed for review.
- `tb.ticket-delivered` and `tb.ticket-closed-tab` send a real email to `INSTANCE_URL` — use a harmless
  one and close the new-ticket dialog without saving.
- Step instructions are bilingual: `prompt` is the English default and
  `prompts.de` the German translation; `kyklos play --lang de` shows the German
  one, `--lang en` (or a missing translation) the English one. Keep both in sync
  and quote the UI labels exactly as the add-on / Thunderbird show them in that
  language. Edit them in the checklist (bump the checklist version when the
  checks change).
- Only manual-step instructions are localized; the check `description`s (also
  shown in reports) stay English.

## Links 
- [Stoic Code Analysis Engine](https://github.com/stefanwerfling/stoa)
- [Kyklos (Greek κύκλος, "cycle") is a deterministic verification, experience and improvement engine for recurring technical procedures](https://github.com/stefanwerfling/kyklos)
- [Verifies Thunderbird WebExtensions](https://github.com/thunderbird/webext-linter)