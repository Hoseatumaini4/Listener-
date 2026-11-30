# Security and privacy

## Protections built in
- Supabase Auth. Every data route checks the user's token with Supabase.
- Registration is open when `ALLOWED_EMAILS` is empty; every user is limited by a server-side plan quota (HTTP 402). Keep Supabase **Confirm email** ON. Set `ALLOWED_EMAILS` to a list to make the app private.
- Plan changes can only be made by the project owner in the SQL editor (`admin_set_plan`); users can only read their plan.
- The server uses each user's own token, so **Row Level Security** isolates users in tables and storage.
  No service_role key is used, and the app refuses to run with one.
- AI keys stay in server environment variables. `/api/config` returns only the public Supabase URL and
  publishable key.
- Input validation, 4 MB audio limit, accepted audio types, per-user daily audio and AI limits
  (usage records cannot be edited or deleted by users).
- Screen text is added as text, never HTML. Content Security Policy and other headers are set in `vercel.json`.
- The service worker never caches API responses. Provider error details go to server logs only
  (logs may contain short provider error messages).
- A consent confirmation is required for each new session.

## Be aware
- **Gemini free tier:** Google's pricing page says this data is used to improve its products. Use a paid
  tier for private recordings.
- Audio goes to your speech provider; transcripts and notes go to your language-model provider.
  **This app does not control their retention or training use.** Read their terms and settings.
  The app itself does not use recordings to train any model.
- Transcripts and notes are stored in your Supabase project until the session is deleted.
  Whoever administers that project can read them. They are not end-to-end encrypted.
- Cloud audio is **off** by default. Pending audio on the device is **not encrypted**; use a screen lock
  and do not use shared devices for private events. Pending audio remains after sign-out.
- The sign-in token is kept in browser storage.
- Limits are safety nets, not a billing cap: simultaneous requests can pass them slightly, and a user
  calling Supabase directly can add rows to their own account (not other accounts). Set spending limits
  with your providers.
- Prompts tell the model to ignore instructions spoken in recordings; this cannot be guaranteed.
- Deleting a session removes its rows and stored audio. Provider logs and database backups follow the
  providers' policies. Deleting a user in Supabase removes their rows but **not** storage files:
  delete their sessions first, or remove their folder in Storage.
- Follow recording-consent and data-protection law where you are (in Tanzania this includes the Personal
  Data Protection Act; get advice if you record others for an organisation).
- This code has had no independent security audit.

## If a key leaks
Revoke it at the provider, create a new one, update Vercel, redeploy. Do not just delete it from GitHub;
it stays in history.
