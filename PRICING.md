# Pricing and upgrade costs (honest version)

All figures are ESTIMATES. Check current prices before you charge anyone:
Gemini API pricing (ai.google.dev/pricing), Vercel pricing, Supabase pricing.

## What it costs YOU to run

| Item | Cost | Note |
|---|---|---|
| Gemini (speech + summaries) | about US$0.17 - 0.25 per hour of audio | Speech-to-text is the biggest part. A 2-hour session = about 180 small AI calls. |
| Vercel | Hobby is free but **not allowed for commercial use**. Pro is about US$20 per month | Use Pro once you charge money. |
| Supabase | Free tier to start; Pro about US$25 per month when you outgrow it | Free projects pause after inactivity. |
| Domain (optional) | about US$10-15 per year | |

Fixed cost once commercial: about US$20-45 per month.
Use a **paid Gemini tier** for public users. The free tier may use your users' data for training.

## What users pay (defaults, change in Vercel env vars)

| Plan | Price / month | Audio / 30 days | AI steps | Your Gemini cost if fully used | Left after AI cost |
|---|---|---|---|---|---|
| Free | 0 | 2 h | 300 | about US$0.35-0.50 | -US$0.35-0.50 |
| Pro | TSh 20,000 (about US$7.7) | 20 h | 3,000 | about US$3.4-5.0 | about US$2.7-4.3 |
| Business | TSh 79,000 (about US$30) | 80 h | 12,000 | about US$13.6-20 | about US$10-16 |

Pro needs about 8-12 paying users just to cover Vercel + Supabase. Most users do not use their full allowance, so real margins are usually better. Each free user costs you at most the figure above.

Prices: `PLAN_PRO_PRICE_TZS`, `PLAN_TEAM_PRICE_TZS`. Allowances: `PLAN_<FREE|PRO|TEAM>_MINUTES`. Exchange rate used for the US$ estimate: `USD_TO_TZS`.

## How a customer upgrades (manual, no payment company)

1. User opens **Plans** and presses *Request Pro*. One pending request per user.
2. You see requests in the Supabase SQL editor: `select * from admin_pending_requests();`
3. You agree payment (mobile money, bank). Then run:
   `select admin_set_plan('user@example.com', 'pro', 31);`
4. The plan is active for 31 days, then returns to Free. No automatic renewal, nothing is charged by the app.

To go automatic later, connect a payment provider (for example Selcom, Flutterwave or Stripe) and call the same `admin_set_plan` from a webhook. This is NOT built.

## Limits and rules

- A recording can be at most 2 hours.
- Allowances count the last 30 days (rolling), shown on the Settings page.
- Switching a summary to the other language writes the summaries again and uses AI steps. Switching back is free (both are kept).
