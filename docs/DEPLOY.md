# Deploying CreoTask

The site runs in two parts:

| Part | Where | What it serves |
|---|---|---|
| Pages | Vercel (`creotask.vercel.app`) | `index.html`, `app.html`, `assets/`, the email-link pages |
| Server | Render (`creotask-api`) | everything under `/api` — accounts, sign-in, profiles, projects — and the SQLite database |

`vercel.json` forwards every `/api/...` request from the Vercel site to the Render server, so the
browser only ever talks to `creotask.vercel.app` (same origin, no CORS setup needed).

Configuration lives in `render.yaml` (server) and `vercel.json` (forwarding). Secrets are entered in
the Render dashboard and are never committed.

## 1. Create the server on Render

1. Sign in at render.com with GitHub and allow access to the `CREOTASK` repository.
2. **New → Blueprint**, pick the repository. Render reads `render.yaml` and proposes the
   `creotask-api` web service on the free plan (no card needed).
3. Fill in the values it asks for (all marked `sync: false`):
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — from Google Auth Platform → Clients
   - `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` — from GitHub → Developer settings → OAuth Apps
   - `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` — an email provider for verification and
     password-reset emails. Without them accounts still work, but no emails are sent (the server
     logs "Not sent").
4. **Apply.**
5. When it is live, open `https://<your-service>.onrender.com/api/health` — it should return
   `{"status":"ok", ...}`.

If Render gives the service a different address than `creotask-api.onrender.com`, change the
destination in `vercel.json` to match and push.

## 1b. Give the server a database that persists (Turso)

The free Render plan wipes its own disk on every redeploy or restart, so the database lives in
Turso (hosted SQLite, free tier) instead. The server picks it automatically when both values are set.

1. Create a free account at turso.tech and a database (region closest to India, e.g. Mumbai or
   Singapore), named `creotask`.
2. Copy its **URL** (starts with `libsql://`) and create a **token** for it (database → *Create token*,
   read and write).
3. In Render, open `creotask-api` → **Environment** and set:
   - `TURSO_DATABASE_URL` = the `libsql://...` URL
   - `TURSO_AUTH_TOKEN` = the token
   Save. Render restarts the server; it creates all tables in Turso on first start.
4. Check it: sign up on the live site, then trigger a redeploy (Render → **Manual Deploy**). The account
   should still be there afterwards.

Keep the token private; never put it in the repository.

## 2. Register the live sign-in addresses

Add these alongside the existing localhost ones:

- **Google** (Google Auth Platform → Clients → your client → Authorized redirect URIs):
  `https://creotask.vercel.app/api/auth/oauth/google/callback`
- **GitHub** (your OAuth App → Add redirect URI):
  `https://creotask.vercel.app/api/auth/oauth/github/callback`

## 3. Check the live site

After pushing, Vercel redeploys with the forwarding rules. Then:

- `https://creotask.vercel.app/api/health` returns `{"status":"ok", ...}`
- `https://creotask.vercel.app/api/auth/oauth/providers` shows `"google": true, "github": true`
- The sign-in dialog shows Continue with Google and GitHub lit, and both complete sign-in
- Creating an account with email works, and the verification email arrives (once SMTP is set)

## Notes

- **Free plan limits:** the service sleeps after about 15 minutes idle, so the next visit takes up to a
  minute. Its own disk is wiped on every redeploy, which is why data lives in Turso (section 1b). Without
  the Turso values the server falls back to a local file and loses data on each restart.
- **Backups:** Turso keeps point-in-time restore on its dashboard; also export before risky changes.
- **Proxy:** `TRUST_PROXY=2` tells the server that requests pass through Vercel and Render, so rate
  limits see each visitor's own address.
- **Payments** stay disabled (`PAYMENTS_MODE=disabled`) until a provider and legal review are approved.
- **Changing the site address** (a custom domain): update `CLIENT_ORIGIN` and `OAUTH_REDIRECT_BASE`
  on Render, and add the new callback addresses at Google and GitHub.
