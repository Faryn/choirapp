# choir app

Private choir practice web app (MVP in progress).

## Current status
- ✅ MVP Phase 1 started: playback technical spike (A/B loop + Web Audio API)
- ⏳ Product MVP (auth, library, admin uploads) pending

## Run playback spike
```bash
cd spike
python3 -m http.server 5174
# open http://localhost:5174/public
```

Load a local MP3 sample with the file picker and test A/B looping.

## Run static app pages
```bash
python3 serve_static.py --directory instances/test/web --port 5175
# open http://localhost:5175/
# page coder: http://localhost:5175/page-coder.html
```

## Local prod/test instances

The test-first rehearsal-desk UI uses a light paper palette, a compact sticky
player, collapsible loop-section controls, and a Settings disclosure for channel
mix, alignment and technical status. See `DESIGN.md`. The score tagger and audio
engine are unchanged. UI-only sizing/dismissal checks: `node tests/rehearsal-layout.test.js`.

Practice and score tagger automatically follow browser/OS light and dark mode,
including changes while open. Score pages remain white. Shared appearance and
contrast checks: `node tests/system-theme.test.js`.

The deployed app uses two separate static roots:

- Prod: `instances/prod/web` on port `5174`, exposed as `/choir`
- Test: `instances/test/web` on port `5175`, exposed as `/choir-test`

Both roots share the same base repertoire files through `web/data -> ../../../data`,
so songs and scores stay in `data/repertoire/01_Aktuelles_Repertoire`. The authored
HTML/CSS/JS lives in `web/`; `instances/test/web` and `instances/prod/web` are
deployed outputs with separate manifests and waveform cache files.

Deploy the current working tree to test:

```bash
python3 deploy_instance.py test --restart
```

Run local test checks against the test instance:

```bash
node tests/url-policy.test.js
node tests/repertoire-data.test.js
node tests/pdf-viewer.test.js
node tests/practice-settings.test.js
node tests/media-cache.test.js
node tests/practice-domain.test.js
node tests/playback-controller.test.js
node tests/http-contract.test.js
node tests/browser-smoke.test.js
CHOIR_TEST_URL=http://127.0.0.1/choir-test/ node tests/browser-smoke.test.js
```

The browser smoke covers the default repertoire, the `?r=aliento` alternate
repertoire, score canvas rendering, and page-coder loading.

Deploy an exact Git ref to prod:

```bash
python3 deploy_instance.py prod --ref production --restart
```

Promote a tested ref to prod:

```bash
python3 deploy_instance.py promote --from-ref main --tag prod-YYYY-MM-DD-N --restart
```

Add `--waveforms` when waveform metadata needs to be regenerated. Systemd unit
templates live in `infra/systemd/`.

### Alternate repertoire manifests

The player and page coder load `./repertoire.json` by default. To test or share
another song set, pass a URL parameter:

```text
/choir-test/?r=aliento
/choir-test/?songs=data/repertoire/02_Aliento
/choir-test/?songs=data/repertoire/02_Test_Repertoire
/choir-test/?repertoire=data/repertoire/02_Test_Repertoire/repertoire.json
```

For safety, both parameters only accept same-site paths under `data/repertoire/`;
remote URLs and paths with `..` are ignored. `songs` points at a web-exposed
folder that contains `repertoire.json`. `repertoire` points directly at a
manifest JSON file. `r` is a short alias for known repertoires, currently
`aliento`. The manifest itself still decides the media/PDF URLs, so alternate
folders need their own generated manifest.

Default change workflow:

1. Make app changes in `web/` and commit them on `main`.
2. Deploy/verify test from the working tree or a test ref.
3. Promote with `deploy_instance.py promote --from-ref <tested-ref> --tag <prod-tag> --restart`.
4. Roll back with `deploy_instance.py prod --ref <prod-tag> --restart`.

The whole app is prepared as one Git repo. Song `sections.json` marker files are
tracked as lightweight authored metadata. Media, score, document assets, generated
manifests, and waveform cache files stay local/ignored.

Safety rails:

- Prod deployments require `--ref` unless `--allow-working-tree-prod` is passed.
- Deployments run smoke checks by default; pass `--no-smoke` only for diagnostics.
- Use `--dry-run` to preview deploy/promote actions without changing refs, files, or services.

## Target MVP outcomes
- Login-protected app
- Admin-managed songs + MP3 tracks
- Member playback with track switching
- A/B loop with practical gapless quality
- Docker deploy on small VPS

### Track version overrides

A song folder may contain an authored `version-groups.json` mapping relative audio filenames to version labels (e.g. `main`). The manifest copies these to `versionGroup`; explicit labels override duration-based guesses, useful when voice exports differ in length without being different arrangements. Within each voice, regular tracks precede Champion tracks, with natural filename ordering.

### Self-contained browser smoke

`npm ci && npx playwright install chromium && npm run test:browser-fixture` runs
against a temporary local server with generated audio and a generated PDF. It
does not require or modify household media. CI runs this alongside unit tests.
The existing browser and HTTP contract checks exercise the richer local test
repertoire separately; they require the test instance and its media.

The practice score viewer renders the first page first and renders additional
pages as they enter the score viewport. Rendered pages remain available while
scrolling back. The PDF data may still be downloaded in full; page-coder keeps
its separate single-page renderer. The fixture browser smoke covers long-score
scrolling, resize, rapid song changes, and track switching in Chromium and
WebKit (`CHOIR_BROWSER=webkit`).

### Server isolation and PDF ranges

Each service uses its own `instances/{test,prod}/server/` runtime snapshot.
Deployment copies the versioned `server/test/` release server alongside the
selected instance’s web assets; editing the checkout cannot change a running
instance on restart until it is explicitly deployed. The systemd drop-in is
`infra/systemd/choir-app-test-isolated.conf`; install it as
`~/.config/systemd/user/choir-app-test.service.d/isolated-server.conf`, then
run `systemctl --user daemon-reload` and restart the test service. The production equivalent is `infra/systemd/choir-app-prod-isolated.conf`;
install it in `choir-app-prod.service.d/` when setting up production.
Test deployments do not alter the production snapshot.

On an uncached score, PDF.js can request byte ranges from the isolated test
server and render while it obtains the rest; the completed document is cached
asynchronously. Previously cached scores still load from IndexedDB. A PDF may
still need much of its content before its first page can be rendered, depending
on its structure. Run `python3 tests/range-server.test.py` to check HTTP range
semantics and the fixture browser test to check offline cache reuse.

### Score previews (test instance)

An image preview can be generated for a score in the **test** web
instance without modifying the source PDF (requires `pdftoppm`, `pdfinfo`,
`ffmpeg` with WebP support, and `ffprobe`):

```bash
python3 scripts/build_score_preview.py --song Africa --web-dir instances/test/web
node tests/preview-browser.test.js
CHOIR_BROWSER=webkit node tests/preview-browser.test.js
node tests/preview-repertoire-browser.test.js
CHOIR_BROWSER=webkit node tests/preview-repertoire-browser.test.js
# To regenerate an Aliento score:
python3 scripts/build_score_preview.py --song amarantine --web-dir instances/test/web \
  --manifest data/repertoire/02_Aliento/repertoire.json
```

The index binds the images to the score URL and fingerprint; a changed score,
missing index, or broken image falls back to the existing PDF viewer. Preview
files are local generated media, excluded from Git, and remain in place across
test deployments. Images use normal browser caching; offline availability is
not guaranteed. The original score remains available via Open PDF. This is an
generated-media deployment, not tracked in Git. Copy or regenerate previews
for each instance when promoting. Regenerate a score after its source PDF
changes; the fingerprint check falls back to PDF until then.
