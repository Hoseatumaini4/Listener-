# Deployment (GitHub + Vercel + Supabase)
First finish SETUP.md steps 4 and 5 (Supabase and AI keys). Running locally first is recommended.

## 1. Put the code on GitHub
1. Create a **private** repository at https://github.com/new.
2. Easiest: install **GitHub Desktop**, choose *Add existing repository* on the `LISTENNOTE-AI` folder
   (accept "create a repository"), commit, then *Publish* with **Keep this code private** ticked.
   `.gitignore` keeps `.env` and `node_modules` out.
3. If you upload through the website instead, drag the folder **contents** (so `package.json` is at the
   top level). **Do not upload `.env` or `node_modules`**; website uploads ignore `.gitignore`.

## 2. Deploy on Vercel
1. At https://vercel.com choose **Add New > Project** and import the repository.
2. Framework preset: **Other**. Leave the build command empty. Output directory `public` (set by `vercel.json`).
3. Under **Environment Variables**, add each name and value from your `.env`:
   `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `ALLOWED_EMAILS`, `STT_BASE_URL`, `STT_API_KEY`,
   `STT_MODEL`, `LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` (optional ones as wanted).
4. Press **Deploy**. After changing a variable later, **Redeploy**.

Vercel's free Hobby plan is intended for personal, non-commercial use. Check the current terms before
offering the app to customers or an organisation.

## 3. Connect the app and database
The two Supabase variables are the connection. Then in Supabase **Authentication > URL Configuration**
set **Site URL** to your Vercel address (for example `https://your-app.vercel.app`) and add it to
**Redirect URLs**. This matters if you ever use email sign-up.

Audio storage is Supabase Storage (the private `audio` bucket from migration 2). Run migration 3 to add the selected summary-language field. It is used only when a
user turns on "Keep audio" in Settings.

**Adding people:** add their email to `ALLOWED_EMAILS`, redeploy, and create them under
Authentication > Users. If you instead allow public sign-up, keep email confirmation **on**.

## 4. First check after deploying (do this before any real event)
1. Open `https://your-app.vercel.app/api/config`. `missing` should be `[]`.
2. Sign in and record 3 minutes. Confirm live notes, final document, PDF and Word.
3. During another test, turn on flight mode for a minute, then off. All pieces should upload.
4. Repeat on **each phone type** you will use.
5. Before a long event, do a rehearsal of similar length and check your AI limits.

## 5. Open and install on a phone
- **iPhone/iPad:** open the address in **Safari** > Share > **Add to Home Screen**.
- **Android:** open in **Chrome** > menu > **Install app** (or **Add to Home screen**).
- **Computer:** Chrome or Edge show an install icon in the address bar.

While recording: keep the app open and the screen unlocked, plug in or charge the battery, and turn on
Do Not Disturb. After stopping, stay on the page until the document appears. If you leave, open the
session later and press **Create final document** (or **Retry saved audio**) on the same device.

## 6. Troubleshooting
| Problem | What to do |
|---|---|
| "Setup is not finished" | Add the listed variables in Vercel, then redeploy. |
| 404 on `/api/config` | `api/`, `server/`, `vercel.json` must be at the repository's top level (or set Vercel's Root Directory). |
| "This email is not allowed" | Check `ALLOWED_EMAILS`, redeploy. |
| "Invalid login credentials" / "Email not confirmed" | Create the user with Auto Confirm, or reset it in Supabase. |
| "The database request failed" | Run all three migrations; check URL and key. Free Supabase projects can pause when idle: resume in the dashboard. |
| "...rejected the API key" | Re-copy the key without spaces; match key and base URL. |
| "...provider status 404 or 400" | Model name or base URL is wrong or retired. |
| "rate limited" | Wait; audio stays on the device. Upgrade the AI plan for long sessions. |
| "AI reply was incomplete" | Long sessions are processed as small time-block requests. Keep `LLM_MAX_OUTPUT_TOKENS` at a modest value such as `2048`; a provider still enforces a hard per-response token ceiling. |
| "request is too large" | Set `LLM_MAX_CONTEXT_CHARS=8000`. This is more likely with non-English speech. |
| "The audio piece is empty" on Vercel only | Add variable `NODEJS_HELPERS=0` and redeploy. |
| Export error mentioning fonts or `?` in PDF | PDF is Western European only; use Word. |
| Microphone blocked | Use https. iPhone: Settings > Safari (or the app) > Microphone. Android: site settings > Microphone. Close other apps using the mic. |
| Recording stopped | The phone suspended it. Tap **Resume**; earlier audio is kept. |
| Old screen after an update | Close all tabs or the installed app, then reopen. |
| Function errors | Vercel project > **Logs**. |
