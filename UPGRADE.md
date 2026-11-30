# Upgrading your existing deployment (v1 to v2)

1. **Database.** Supabase > SQL Editor > run `0003_summaries_and_plans.sql`, then `0004_live_usage.sql` (both in `supabase/migrations/`). Run each once. Your sessions and segments stay.
2. **Environment variables (Vercel > Settings > Environment Variables).**
   - Add the ones in `.env.example` under "Optional tuning", "Plans" and "Shown on the Plans page".
   - Anyone who signs in can use the app. An old `ALLOWED_EMAILS` list is now ignored unless you set `PRIVATE_APP=true`.
   - Remove `LLM_MAX_CONTEXT_CHARS`, `DAILY_AUDIO_MINUTES`, `DAILY_LLM_CALLS` (no longer used).
   - Set `LLM_MAX_OUTPUT_TOKENS=8192`.
3. **Supabase Auth.** Authentication > Providers > Email: keep **Confirm email** ON. Add your Vercel URL under URL Configuration.
4. **Push to GitHub and redeploy** (see README, "Update the GitHub repo"). Vercel redeploys on push.
5. **Gemini.** Move to a paid tier before inviting the public.
6. Open the site, register, record 2 minutes, press Finish. Old sessions still open; new summaries are in the new format.
7. If a browser shows the old design, hard-refresh once (the service worker cache is renamed, so it updates itself).
