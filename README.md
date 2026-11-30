# ListenNote AI

**Listen deeply. Understand intelligently. Keep what matters.**

A web app (installable PWA) that records a talk in short pieces, turns each into text, then has a language
model rebuild the *meaning* into organised notes with sources, and exports PDF, Word, Markdown and TXT.

## Start here
1. [SETUP.md](SETUP.md): run it on your computer (about 30 minutes the first time).
2. [DEPLOYMENT.md](DEPLOYMENT.md): put it online and on your phone.
3. [TESTING.md](TESTING.md): **what has and has not been verified.** Read before relying on it.
4. [SECURITY.md](SECURITY.md): privacy and protection of recordings and keys.

## How it works
    Phone microphone -> 30 s standalone audio files -> saved on the phone (IndexedDB)
      -> /api: speech recognition -> transcript segment (evidence)
      -> every ~90 s: understanding + entity and fact extraction, with session memory
      -> grounding check (flags names and numbers not found in the speech)
      -> live notes -> final synthesis -> editable document -> export

| Folder | Contents |
|---|---|
| `public/` | App screens, recorder, offline queue, service worker, icons, styles |
| `api/`, `server/` | API, pipeline, database access |
| `server/ai/` | Speech and language-model interfaces, prompts, grounding, memory, document synthesis |
| `server/export/` | PDF, DOCX, Markdown, TXT |
| `supabase/migrations/` | Tables, Row Level Security, private audio bucket |
| `scripts/`, `tests/` | Local server, settings check, automated tests and test data |

Each semantic record (`segments.analysis`) holds: `segment_id, timestamp, topic, central_idea,
supporting_ideas, explanation, entities, numerical_facts, references, importance, confidence, note_content`.
Extracted entities are in `sessions.notes`; the final document is in `sessions.document`.

**Changing AI provider:** edit environment variables. Any OpenAI-compatible speech and chat API works;
Google Gemini is supported for both, and Anthropic for the language model. Another API style needs one function in `server/ai/stt.js` or `llm.js`.

## Differences from the original specification
- **Plain JavaScript and CSS, not Next.js/React/TypeScript/Tailwind/Lucide.** Those packages could not be
  installed where this was built, so code using them could not have been run. There is no build step.
- Only two runtime packages: `docx` and `pdf-lib`. No lock file is included; `npm install` creates one.
- The processing queue lives on the device (durable, retried). The server processes each request directly;
  there is no separate server job queue.

## Known limits
- Keep the screen open and unlocked. Browsers may stop the microphone in the background. Reliable
  locked-screen recording needs a future native app (Android foreground service, iOS audio background mode).
- Up to about 30 s of the piece being recorded can be lost if the browser or phone kills the app suddenly.
  Restarting the recorder between pieces can also clip a fraction of a second.
- Starting a new session needs internet. A running session keeps recording offline.
- Audio waiting on the phone is lost if you clear browser data or the system removes site storage.
  On iPhone, use the installed Home Screen app consistently and process sessions soon.
- Flags catch many unsupported names and numbers, **not words the speech recogniser misheard**, and not
  wrong meaning. They can also raise false alarms (number words in languages other than English, expanded acronyms).
- PDF supports Western European characters only; others print as `?`. Word, Markdown and TXT keep them.
  Document dates are in UTC.
- Speaker is only a name you type or one identified from what was said. Voices are not told apart.
- No in-app password reset (reset or recreate the user in Supabase), no automatic age-based deletion,
  and no in-app audio playback. Costs are logged as tokens and audio seconds (`usage_events`), not money.
- Very long sessions: overview sections are written from condensed notes (the document says so);
  detailed notes remain complete. A very large export may exceed Vercel's 4.5 MB response limit.

## Later phases (not built)
Speaker separation, smarter automatic restructuring, semantic search, document templates, analytics,
native apps, password reset, scheduled retention.


## Version 2

New: professional redesign (light and dark), summary pyramid (1, 3, 10, 30 minutes, 1 hour, 2 hours; each level built from the smaller ones), very simple final summary, English or Kiswahili summaries, sessions up to 2 hours, log export (CSV, JSON, Markdown, text), open registration with plans and honest pricing.

- Existing deployment? Follow **UPGRADE.md**.
- Costs and how to activate paid plans: **PRICING.md**.

Real time: audio is sent in 15-second pieces, a "Right now" draft of the last ~90 seconds updates every few seconds while you speak (not billed as an AI step), and each finished minute is summarised straight away.

### Update the GitHub repo

```bash
cd LISTENNOTE-AI
git init                      # skip if this folder is already a repo
git add -A
git commit -m "ListenNote AI v2: redesign, summary pyramid, languages, exports, plans"
git branch -M main
git remote add origin https://github.com/YOUR-USER/YOUR-REPO.git
git push -u origin main       # add --force only if you want to replace the old files
```

Never commit `.env` (it is in `.gitignore`).
