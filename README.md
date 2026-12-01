[![Made with pollinations.ai](https://raw.githubusercontent.com/pollinations/pollinations/main/packages/ui/src/brand/badge-made-with.svg)](https://pollinations.ai/?ref=badge)

# Song Coach

Record a phrase or short melody in your browser: Pollinations transcribes your speech and coaches your delivery, while your singing pitch contour is scored locally.

A frontend-only speaking and singing practice app. No build step, no backend, no app key and no secrets in the repository.

## Features

- **Speaking** — pick a target phrase, record with `getUserMedia`/`MediaRecorder`, transcribe with `openai/whisper-large-v3`, then see word-by-word scoring (exact, near-miss, missed, added).
- **Singing** — follow a seven-note contour. Pitch is estimated locally from the microphone with a Web Audio `AnalyserNode` and autocorrelation; the app reports shape accuracy, average semitone error and direction accuracy.
- **Coaching** — `z-ai/glm-5.3-flash` turns the measurements into one short, specific tip for either mode.
- **Bring your own Pollen** — `<polli-connect>` from `@pollinations/ui` runs the Pollinations Pay sign-in. The visitor's scoped `sk_` key is used for each request; nothing is stored or sent to this app's server (there is none).

## Run locally

```bash
python3 -m http.server 8000
```

Open `http://localhost:8000/`. Microphone access requires HTTPS or localhost. Add `?demo=1` for a clearly labelled preview of the results panels without using a microphone or key.

## API assumptions

- `POST https://gen.pollinations.ai/v1/audio/transcriptions` accepts `multipart/form-data` with `file`, `model`, `response_format=json`, `language` and `temperature`; no public audio URL is needed. Verified against `APIDOCS.md` and the live model registry.
- `POST https://gen.pollinations.ai/v1/chat/completions` is OpenAI-compatible and accepts the visitor's `sk_` key via `Authorization: Bearer`.
- `GET https://gen.pollinations.ai/account/balance` is used only for a balance line; failure does not block a review.
- CORS preflight for both POST endpoints returns `204` with `access-control-allow-origin: *` and allows `authorization,content-type`.

## Tests

```bash
node --test
```

Tests cover phrase normalization, word scoring and pitch-contour scoring.

## Deploy

Static files are published through GitHub Pages at `https://scalyxapp-jpg.github.io/song-coach/`.
