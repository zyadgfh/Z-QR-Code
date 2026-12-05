# QR Menu film v2: how it's built

Everything runs locally from fictional data. No production access, no paid render service.

```
video/v2/
  timeline.mjs           single source of truth: 32 beats (spoken text, speaker, visual)
  plan.json              generated timing (from measured TTS durations) + QR matrices
  plan-cut15.json / plan-cut30.json   cutdown plans (same beats, same audio lines)
  film/                  GSAP composition (index.html?fmt=169|45&plan=cut15|cut30) + thumb.html
  assets/food/           10 generated food photos used by the demo menu
  assets/ui/             real product screenshots captured from the local demo (fictional data)
  assets/voice/          per-speaker TTS clips (A/O/N1/N2.wav) + split lines + mixes
  scripts/demo-v2.cjs    isolated in-memory server on :8080 with two fictional cafés
  scripts/capture.mjs    Playwright capture of the whole customer → dashboard journey
  scripts/split_voice.py splits each speaker clip into lines (DP alignment on pauses)
  scripts/plan.mjs       builds plan*.json
  scripts/mix.py         voice + synthesized SFX, loudness -16 LUFS
  scripts/render.mjs     frame-accurate renderer → video/output/*.mp4
  scripts/frames.mjs     review stills
  deliverables/          final MP4s, thumbnail, cover
  SCRIPT.md              spoken script with timecodes
  MARKETING_KIT.md       ads, posts, WhatsApp message
```

## Rebuild

From the repo root: `npm ci && npm run build`. From `video/`: `npm ci`, and create a venv in `.media/venv` with `imageio-ffmpeg numpy pillow`.

```bash
node video/v2/scripts/demo-v2.cjs &                          # fictional demo on :8080
cd video
STEP=customer,dash-order,rate node v2/scripts/capture.mjs    # fresh server first: the chat session is per device
STEP=dash-tour,mocha node v2/scripts/capture.mjs
node v2/scripts/settings-crops.mjs
.media/venv/bin/python v2/scripts/split_voice.py
node v2/scripts/plan.mjs && PLAN=cut15 node v2/scripts/plan.mjs && PLAN=cut30 node v2/scripts/plan.mjs
.media/venv/bin/python v2/scripts/mix.py && .media/venv/bin/python v2/scripts/mix.py cut15 && .media/venv/bin/python v2/scripts/mix.py cut30
FMT=169 node v2/scripts/render.mjs && FMT=45 node v2/scripts/render.mjs
PLAN=cut15 FMT=45 node v2/scripts/render.mjs && PLAN=cut30 FMT=45 node v2/scripts/render.mjs
node v2/scripts/thumb.mjs
```

Edit wording in `timeline.mjs`. If the spoken text changes, regenerate that speaker's clip with the same voice, then run split → plan → mix → render.

Demo logins (local only, fictional): `owner@rokn-elbon.demo` / `film-demo-2026`.

## Mizan redesign (Dec 2026)

The film was re-captured after the site moved to the Mizan look: IBM Plex Sans Arabic, iOS-blue accent (`#0a84ff` on `#05070c`), grouped white cards. Same voices and SFX. The mobile-app line (beat `s5`) was dropped because the store apps are not released yet, so the film is now 3:37. The web copy of the 16:9 film lives at `client/public/media/z-qr-film.mp4` with its poster next to it.
