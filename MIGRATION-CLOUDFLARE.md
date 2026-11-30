# MYAH: move from Vercel to Cloudflare Workers

Plan written 30 Nov 2026, before payments go live (`PAYMENTS_ENABLED` is off, Stripe is in test
mode). Goal: run myahsits.com (and grottositters.com) on Cloudflare, so every site we run is on one
platform, and stop needing Vercel Pro (US$20/month) for a commercial app.

## What MYAH is today

- Astro 6.1 with `@astrojs/vercel`, `output: "static"`, 61 routes with `prerender = false`
  (47 API endpoints: auth, billing, messages, sits, admin, owner, review, cron…).
- Services: Supabase (`@supabase/supabase-js`), Stripe 23 (checkout, portal, webhook already uses
  `constructEventAsync`), Resend (emails), `bcryptjs` (passwords, cost 12).
- One Vercel cron: `/api/cron/quote-reminders` at `17 22 * * *` (UTC), authorised with
  `Authorization: Bearer <CRON_SECRET>`.
- `node:crypto` used in `src/lib/antibot.ts` (createHash), `src/pages/api/quote-save.ts` and
  `src/pages/api/enquiry-photos.ts` (randomBytes).
- Secrets read through `import.meta.env`: RESEND_API_KEY, SESSION_SECRET, SUPABASE_URL,
  SUPABASE_ANON_KEY, STRIPE_WEBHOOK_SECRET, CRON_SECRET, SITE_LAUNCHED, ADMIN_NOTIFY_EMAIL,
  ADMIN_EMAILS; plus STRIPE_SECRET_KEY and PAYMENTS_ENABLED (see `src/lib/billing.ts`).
- `vercel.json`: headers for `/sw.js` and `/manifest.json`, and the cron.
- Domains on the Vercel project: myahsits.com, www.myahsits.com, grottositters.com,
  www.grottositters.com. Registered at Namecheap.

## Decisions

1. **Cloudflare Workers (with static assets), not Pages**, using `@astrojs/cloudflare`. Pages
   Functions also works, but Workers is where Cloudflare is putting new features (cron triggers,
   observability) and the Astro adapter targets it.
2. **Workers Paid plan, US$5/month.** bcrypt at cost 12 needs roughly 200-300 ms of CPU per
   signup/login; the free plan allows 10 ms CPU per request, so logins would fail there. Paid
   allows 30 s. (Alternative later: move to WebCrypto PBKDF2/scrypt, which would need a gradual
   rehash on login. Not part of this move.)
3. **Secrets via `astro:env`** (`envField.string({ context: "server", access: "secret" })`),
   read at runtime, never inlined into the build. Replace every `import.meta.env.<SECRET>` with
   `getSecret("<NAME>")` from `astro:env/server` (or `import { NAME } from "astro:env/server"`).
4. **Cron with a Cloudflare Cron Trigger** on the same Worker, calling the existing
   quote-reminders logic. If the adapter's custom entrypoint (`workerEntryPoint`) is awkward, the
   fallback is a GitHub Actions schedule that calls the endpoint with the bearer secret.
5. **Keep the repo in GrottoSeekers** (it's Callum and Niamh's own business, not a client) and
   **make it private**. The repo root holds many personal pet photos and a zip that should not be
   public. Consider moving them out of the repo or into `assets/` that isn't deployed.

## Steps (in a fresh session, on a branch)

### 1. Code (no live change)
- Upgrade Astro 6 → 7.4.13+ (keep `compressHTML: true` so text spacing doesn't change), swap
  `@astrojs/vercel` for `@astrojs/cloudflare`, keep `output: "static"` with the per-route
  `prerender = false`.
- Add `wrangler.jsonc`: name `myah`, `compatibility_date` today, `compatibility_flags:
  ["nodejs_compat"]` (for `node:crypto`), assets directory from the adapter, `triggers.crons:
  ["17 22 * * *"]`, observability on.
- Define all secrets/vars in `astro.config.mjs` `env.schema`; replace `import.meta.env.X` reads;
  remove the `globalThis.process?.env` fallback in the cron route.
- Stripe: construct the client with `httpClient: Stripe.createFetchHttpClient()` (Workers has no
  Node http). The webhook already uses `constructEventAsync` (correct for Workers).
- Move the `vercel.json` headers to `public/_headers`; add the security headers we use on every
  site (HSTS, nosniff, frame DENY, referrer policy, CSP allowing Supabase, Stripe and anything the
  app loads; check every page in a browser for CSP errors). Remove `vercel.json` and `public/CNAME`.
- Add `.github/dependabot.yml` and `.node-version` (24).
- `npm run build` and `npx wrangler dev`: run through signup, login, logout, quote save,
  enquiry with photos, messages, admin pages, checkout (Stripe test mode), billing portal,
  webhook (`stripe listen --forward-to`), and the cron route with the bearer header.

### 2. Cloudflare (you, in the dashboard)
- Subscribe to Workers Paid (US$5/month).
- Workers & Pages → Create → **Workers** → import `GrottoSeekers/myahsits` (the Cloudflare app
  needs access to that repo), build command `npm run build`, deploy command `npx wrangler deploy`.
- Settings → Variables and Secrets: add every secret (copy values from Vercel → Settings →
  Environment Variables; never paste them in chat). Skip the unused `NEXT_PUBLIC_*` ones and the
  `SSION_SECRET` typo.
- Test everything on the `*.workers.dev` address (Stripe still in test mode).

### 3. Domains (same method as the client sites)
- Connect myahsits.com and grottositters.com to Cloudflare (Quick scan, Free plan for DNS).
  **Keep every email record**, especially **Resend's** sending records (`send` MX/TXT,
  `resend._domainkey`), SPF and DMARC, or MYAH's emails stop sending. Switch the website records
  to DNS only during the move.
- Namecheap → Custom DNS → the two Cloudflare nameservers. Wait for Active.
- Worker → Settings → Domains & Routes → add `www.myahsits.com` and `myahsits.com` (+ the
  grottositters ones). Redirect rules as needed (canonical is `www.myahsits.com`).
- Stripe dashboard: the webhook URL stays the same domain, so it keeps working; send a test event.
- Supabase: if any auth redirect URLs are set, they stay the same domain.

### 4. After it's live
- Check: securityheaders.com grade A, signup/login, emails arrive, a test checkout, the cron runs
  (Worker → Logs the next night).
- Delete the Vercel project `grottoseekers`, then downgrade/close the Vercel team if nothing else
  needs it (the old draft previews can be rebuilt from `client-starter` when a client signs up).
- DNSSEC on both domains; auto-renew and domain lock at Namecheap; make the repo private.
- Turn `PAYMENTS_ENABLED` on only after a full test-mode run on the live domain.

## Cost
Vercel Pro US$20/month → Cloudflare Workers Paid US$5/month (DNS and the client sites stay free).
