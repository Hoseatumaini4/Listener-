# Setup (run on your computer)

## 1. Extract the ZIP
Windows: right-click `LISTENNOTE-AI.zip` > **Extract All**. Mac: double-click it. You get a `LISTENNOTE-AI` folder.

## 2. Install Node.js
Download **Node.js 22 LTS** from https://nodejs.org and install it. Open Terminal (Mac) or PowerShell
(Windows) and check: `node -v` should start with `v22`.

## 3. Install dependencies
    cd path/to/LISTENNOTE-AI
    npm install

## 4. Create the Supabase project (database and sign-in)
1. Sign up at https://supabase.com and choose **New project**. Save the database password.
2. **SQL Editor > New query**: paste all of `supabase/migrations/0001_init.sql`, press **Run**.
3. New query: paste `supabase/migrations/0002_storage.sql`, press **Run**.
   Run each file **once only**, in that order. Never run anything from `tests/` in Supabase.
4. In **Table Editor** you should see `preferences`, `sessions`, `segments`, `usage_events`.
5. Copy the **Project URL** and the **Publishable key** (`sb_publishable_...`) from **Project Settings**
   (Data API / API Keys). Do not use a secret or service_role key.
6. **Authentication > Users > Add user**: enter your email and a password of 8+ characters and tick
   **Auto Confirm User**. This avoids confirmation emails.
7. In Authentication sign-in settings, turn **off** "Allow new users to sign up".

## 5. Get AI keys
**Suggested start: Groq** (https://console.groq.com > **API Keys**). One key does both jobs, and it has a free plan.

| Setting | Value |
|---|---|
| `STT_BASE_URL`, `LLM_BASE_URL` | `https://api.groq.com/openai/v1` |
| `STT_API_KEY`, `LLM_API_KEY` | your Groq key |
| `STT_MODEL` | `whisper-large-v3-turbo` (`whisper-large-v3` is more accurate and costs more) |
| `LLM_PROVIDER` | `openai` (means "OpenAI-compatible") |
| `LLM_MODEL` | `openai/gpt-oss-120b` |

**Free plan limits** (as listed in November 2026; check your Limits page): speech 20 requests/min and
about 8 hours of audio/day; `gpt-oss-120b` 8,000 tokens/min and 200,000 tokens/day. The language-model
limit is the tight one. Our unmeasured estimate is that it covers only about **one hour of talk per day**.
For long events, use a paid plan. If a limit is reached, notes are delayed; try again later.

**Google Gemini** (not tested against the live service). Create a key at https://aistudio.google.com/apikey:

    STT_PROVIDER=gemini
    STT_API_KEY=your-gemini-key
    STT_MODEL=gemini-3.1-flash-lite
    LLM_PROVIDER=gemini
    LLM_API_KEY=your-gemini-key
    LLM_MODEL=gemini-3.1-flash-lite
    LLM_MAX_OUTPUT_TOKENS=8000

Base URLs are ignored. **Privacy:** Google's pricing page says free-tier data is used to improve its
products; paid-tier data is not. Do not use the free tier for private or sensitive recordings, or without
the agreement of the people recorded. Check your request limits in AI Studio: this app sends about two
speech requests per minute, plus note requests.

**Alternatives** (not tested against the live services):
- OpenAI: base URLs `https://api.openai.com/v1`, `STT_MODEL=gpt-transcribe`, `LLM_MODEL=gpt-6.1-terra`.
  (`whisper-1` and `gpt-4o-transcribe` are scheduled to shut down in February 2027.)
- Claude for notes: `LLM_PROVIDER=anthropic`, `LLM_BASE_URL=` (empty), `LLM_MODEL=claude-haiku-5-5`
  or `claude-sonnet-5-5`, plus an Anthropic key. Speech still needs another provider.

Model names change. If you see "provider status 404", check the provider's current model list.

## 6. Environment variables
Copy `.env.example` to a new file named `.env` in the same folder, and fill it in.
(Mac Finder hides files starting with a dot: press Cmd+Shift+. to show them. In a terminal: `cp .env.example .env`.)
Set `ALLOWED_EMAILS` to your email. **Never share or upload `.env`.**

## 7. Check, then run
    npm run check     # every line should say PASS (uses a tiny amount of AI quota)
    npm run dev
Open http://localhost:3000 and sign in.

## 8. Test the microphone
Choose **START LISTENING**, allow the microphone, and read a paragraph aloud containing a name, a number
and a date. The sound bars should move. Speak for **3 minutes**; notes should appear after about 2.
Press **Stop session**, wait for the document, compare it with what you said, and export PDF and Word.

On the computer, `localhost` works. A phone cannot use `http://192.168...` for the microphone because
browsers require **https**, so test phones after deploying.

Troubleshooting is at the end of [DEPLOYMENT.md](DEPLOYMENT.md).


## Version 2 additions

1. Also run `supabase/migrations/0003_summaries_and_plans.sql`.
2. Open registration is the default (an old `ALLOWED_EMAILS` is ignored unless `PRIVATE_APP=true`). Keep **Confirm email** ON in Supabase Auth.
3. Use a paid Gemini tier for public users; Vercel Pro for commercial use. See PRICING.md.
