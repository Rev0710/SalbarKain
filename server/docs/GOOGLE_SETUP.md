# Google setup: reset-code emails (Gmail API) and Sign in with Google

One Google OAuth client powers both features:

- **Reset-code emails** go out through the Gmail API over HTTPS. This works on Render's free plan, which blocks SMTP ports.
- **Sign in with Google** lets residents log in or sign up with one click. Merchants, NGOs and admins still use their password.

Do every step while signed in to the Gmail account that should send the codes (for example `salbarkain@gmail.com`).

## 1. Create the project

1. Open https://console.cloud.google.com/
2. Click the project picker at the top left, then **New project**.
3. Name it `SalbarKain`, click **Create**, then select it in the picker.

## 2. Turn on the Gmail API

1. Open https://console.cloud.google.com/apis/library/gmail.googleapis.com
2. Make sure `SalbarKain` is selected at the top, then click **Enable**.

## 3. Set up the consent screen (Google Auth Platform)

1. Open https://console.cloud.google.com/auth/overview and click **Get started**.
2. **App information:** app name `SalbarKain`, user support email = your Gmail. Next.
3. **Audience:** choose **External**. Next.
4. **Contact information:** your Gmail. Next.
5. Tick the agreement and click **Create**.
6. Left menu **Data Access** → **Add or remove scopes** → in "Manually add scopes" paste
   `https://www.googleapis.com/auth/gmail.send` → **Add to table** → **Update** → **Save**.
7. Left menu **Audience** → under Publishing status click **Publish app** → **Confirm**.
   It must say **In production** before step 5. Refresh tokens made in "Testing" stop working after 7 days.

## 4. Create the OAuth client

1. Left menu **Clients** → **Create client**.
2. Application type: **Web application**. Name: `SalbarKain Web`.
3. **Authorized JavaScript origins** → Add URI, one per line:
   - `http://localhost:5173`
   - `http://localhost`
   - `https://salbar-kain.vercel.app`
4. **Authorized redirect URIs** → Add URI: `https://developers.google.com/oauthplayground`
5. Click **Create**. Copy the **Client ID** and **Client secret** into a private note now; the secret is shown only once.

## 5. Get the Gmail refresh token (OAuth Playground)

1. Open https://developers.google.com/oauthplayground
2. Click the **gear icon** (top right) → tick **Use your own OAuth credentials** → paste the Client ID and Client secret → **Close**.
3. On the left, in **Input your own scopes**, paste `https://www.googleapis.com/auth/gmail.send` → **Authorize APIs**.
4. Choose the sender Gmail account. Google warns "Google hasn't verified this app": click **Advanced** → **Go to SalbarKain (unsafe)** → **Continue**. This is your own app, so it's safe.
5. Back in the Playground, click **Exchange authorization code for tokens**.
6. Copy the **Refresh token** (starts with `1//`). Ignore the access token.

## 6. Put the values in your env files (never commit them)

`server/.env`:

```
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
GMAIL_REFRESH_TOKEN=1//your-refresh-token
SMTP_FROM=SalbarKain <salbarkain@gmail.com>
```

`client/.env`:

```
VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
```

No quotes needed. The client ID is public; the secret and refresh token are not.

## 7. Test locally

```
npm install
npm run dev
```

- Forgot password → the code should arrive within seconds.
- Sign in page (Resident) → a "Sign in with Google" button appears under the form.

## 8. Go live

- **Render** → your service → **Environment**: add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `SMTP_FROM`, and set `NODE_ENV=production`. Save (Render redeploys).
- **Vercel** → project → **Settings → Environment Variables**: add `VITE_GOOGLE_CLIENT_ID`, then **Redeploy**.
- Push the code to GitHub so both pick up the new version.

## Troubleshooting

| Server log / symptom | Fix |
|---|---|
| `GMAIL_REFRESH_TOKEN_INVALID` | Token expired or revoked. Check the app is **In production**, then redo step 5. |
| `GOOGLE_TOKEN_REJECTED` | Client ID or secret in `.env` doesn't match the client the token was made with. |
| `GMAIL_API_REJECTED` | Gmail API not enabled (step 2), or the token lacks the `gmail.send` scope. |
| Google button missing | `VITE_GOOGLE_CLIENT_ID` not set, or the dev server wasn't restarted after editing `client/.env`. |
| "origin is not allowed" / error 400 on the button | Add the exact site address to **Authorized JavaScript origins** (step 4). Changes can take a few minutes. |
| `redirect_uri_mismatch` in the Playground | Add `https://developers.google.com/oauthplayground` to **Authorized redirect URIs**. |

Sending limit for a normal Gmail account is about 500 emails a day, plenty for the demo.
