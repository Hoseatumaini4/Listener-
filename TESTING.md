# Testing

Run `npm test` (no internet or keys needed). Optional database test on an **empty local** PostgreSQL:
`sh scripts/test-db.sh <connection-string>`.

## What was verified when this was built (26 November 2026)
- **21 automated tests passed.** They use `tests/fake-services.js`, a stand-in for Supabase and the AI APIs.
- **Database:** both migrations and `tests/rls_test.sql` passed on PostgreSQL 16 with small imitations of
  Supabase's `auth` and `storage` objects (`tests/rls_stub.sql`).
- **Browser:** headless Chromium with a phone-size screen and a synthetic microphone, against the stand-ins:
  sign-in, new session, ~100 s recording, a network outage, upload after reconnecting, live notes, pause and
  resume, final document, search, edit, four downloads, settings and library, no sideways scrolling.
  All 5 audio pieces arrived once, each played back on its own (checked with ffmpeg), none left queued.
- **Second browser run** after a fix: trying to leave the screen did not stop recording; sound bars moved.
  The one later change (a `reasoning_effort` setting sent to gpt-oss models) was covered only by re-running `npm test`.
- PDF and Word exports from the first run were rendered and inspected (Word through LibreOffice).

## Added later: Google Gemini support
5 more tests (26 in total) check the requests and reply handling with simulated replies. **No request has
been sent to the real Gemini service**, and the browser test was not repeated with it. Recordings from each
phone type (Android WebM, iPhone MP4 sent as M4A) must be tried for real.

## NOT verified
- A real Supabase project, Vercel deployment, or any real speech or language model.
- **Quality of the notes with real speech**, including whether meaning is rebuilt rather than copied,
  whether names survive recognition, and how well distant ideas are connected. The stand-in returns
  fixed answers, so it proves wiring and checks only.
- Real iPhone, iPad, Android, Safari, Firefox or Edge; real room audio; installation on a device.
- Long sessions (an hour or more), battery use, phone calls or screen locking during recording.
- `npm install` from the public registry (packages already on the build machine were used).

## Acceptance checklist (do after deploying)
| # | Criterion | Status at build | Your result |
|---|---|---|---|
| 1 | Opens on a smartphone | Phone-size browser only | |
| 2 | Microphone permission | Auto-granted in test | |
| 3 | Start and stop | Passed (browser) | |
| 4 | Audio captured and uploaded | Passed (synthetic mic) | |
| 5 | Speech to text | Wiring only | |
| 6 | Meaning rebuilt, not copied | **Not verified** | |
| 7 | Names and facts preserved | Checker tested; real models not | |
| 8 | Ideas connected across segments | Revision logic tested; real models not | |
| 9 | Live notes update | Passed (stand-in AI) | |
| 10 | Final notes comprehensive and coherent | **Not verified** | |
| 11 | PDF export | Passed | |
| 12 | Word export | Passed | |
| 13 | Previous sessions accessible | Passed (stand-in database) | |
| 14 | Interruptions keep recordings | Network outage passed; phone interruptions not | |
| 15 | Keys not exposed | Config response tested | |
| 16 | Android, iOS, desktop | **Not verified on devices** | |

### Note quality test (for 5 to 10)
Read this aloud, with pauses, then continue talking for a few minutes:

> "Um, so Professor Joseph explained that the National Panel Survey, conducted by the National Bureau of
> Statistics, helps us understand household welfare in Tanzania. You know, it follows households over time.
> So read chapter three before Friday. Sorry, I meant before Monday."

Expect: clear rewritten notes; all names kept; no new facts; the deadline corrected to Monday.
Also try your own accent, your event's language, and a noisy room, and compare against the sources.


## Version 2 status

- `npm test`: 41 tests pass (planner, endpoints, quotas, exports, languages) using fake Supabase/AI servers.
- `scripts/test-db.sh`: SQL migrations and Row Level Security tested on PostgreSQL 16.
- UI opened in headless Chromium (desktop, phone, dark): no console errors or CSP violations.
- NOT tested: real Gemini, real Supabase Auth/email, real phone microphones, real 2-hour recordings. Do a 5-minute and a 30-minute real test after deploying.
