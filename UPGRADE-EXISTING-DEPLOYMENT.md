# Upgrade ListenNote AI (existing Vercel + Gemini + Supabase deployment)

This upgrade keeps your existing Gemini and Supabase project. It adds staged summaries, English/Swahili output selection, transcript export, and a refreshed interface.

## 1. Back up first
- Keep a copy of the current GitHub repository.
- Do not delete or recreate your Supabase project.
- Do not replace your existing Gemini or Supabase environment-variable values.

## 2. Run one new Supabase migration
In Supabase, open **SQL Editor → New query** and run the complete file:

`supabase/migrations/0003_summary_language.sql`

This adds `output_language` to existing sessions. Existing sessions default to English. Do not rerun migrations 0001 or 0002.

## 3. Deploy the updated source
Replace the source files in your GitHub repository with the contents of this updated project, commit, and push. Vercel should deploy automatically. If it does not, open Vercel → Deployments and redeploy the latest commit.

Keep the existing Gemini configuration. The app still uses the Gemini provider and your existing key/model. The code now limits each Gemini response to a small, safe output size and processes long sessions in stages.

## 4. Check the usage limits
For a two-hour session, set these Vercel environment variables if they are currently lower:
- `DAILY_AUDIO_MINUTES=120` or higher
- `DAILY_LLM_CALLS=300` or higher

The app may use about 180 summary-generation calls for a full two-hour timeline, plus speech-note analysis and the final overview. Gemini's own account quotas and rate limits still apply. If a provider quota is reached, the saved timeline progress remains and you can retry later.

`LLM_MAX_OUTPUT_TOKENS` is optional; the code defaults to 2048 and caps each Gemini completion at 2048. A provider always has a hard per-response limit. The fix is that no two-hour transcript is sent as one giant output request.

## 5. New features
- Choose English or Kiswahili as the final summary language when creating a session.
- Generate one-minute summaries first, then three-minute summaries, ten-minute summaries, thirty-minute summaries, one-hour summaries, and finally a two-hour summary. Each higher level is built from smaller summaries.
- Export the recognised speech transcript using **Export transcript**.
- Export the final document (including its time-based summaries) as PDF, Word, Markdown, or TXT.
- Sessions are limited to two hours.

## Important limitation: prerecorded video files
This version supports recordings made inside ListenNote AI and their recognised speech logs. It does **not** yet provide direct upload of arbitrary MP4/MOV video files. Direct video-file import needs a separate audio-extraction/upload workflow; do not assume a video file can be uploaded in this version.
