# InsightBoard — Business Intelligence Dashboard

InsightBoard is a web-based Business Intelligence (BI) tool. A user signs up
with email + OTP verification, uploads a CSV dataset (or uses the built-in
demo dataset), builds charts with a visual query builder, and saves them as
dashboards that can be shared with other users.

## Features

- Email signup with 6-digit OTP verification, login, forgot/reset password
- JWT access token + httpOnly refresh-token cookie, bcrypt password hashing
- CSV upload with automatic column-schema detection
- Visual query builder (x-axis, y-axis, SUM / AVG / COUNT / MIN / MAX, filters)
- Bar, line and pie charts (Recharts)
- Saved dashboards, sharing with viewer/admin roles
- Built-in demo dataset: College Student Analytics (105 students)

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS |
| Backend | Node.js, Express 4, TypeScript |
| Database | SQLite (sql.js) locally, PostgreSQL/Supabase when `DATABASE_URL` is set |
| Auth | OTP by real email (Gmail SMTP + App Password, or Gmail API), bcrypt, JWT |
| Charts | Recharts |

## Run locally (demo / viva)

```bash
npm install
npm run dev
```

Open http://localhost:3000

No email setup is needed for the demo: if no email variables are filled, the
app runs in **demo mode** and shows the OTP on screen after signup. As soon as
real email is configured (below), demo mode turns off by itself and the OTP
is only sent to the user's real email inbox.

## Environment variables

Copy `.env.example` to `.env` and fill what you need. Never commit `.env`.

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port (default 3000) |
| `APP_URL` | Public URL of the app (used in invite emails) |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Long random secrets for signing tokens |
| `DATABASE_URL` | Optional PostgreSQL connection string |
| `SMTP_USER`, `SMTP_PASS` | **Recommended:** sender Gmail + its 16-digit App Password, for real OTP email |
| `SMTP_HOST`, `SMTP_PORT` | Optional SMTP server override (default `smtp.gmail.com`, `465`) |
| `CLIENT_ID`, `CLIENT_SECRET`, `REFRESH_TOKEN` | Alternative Gmail API OAuth values (used only when SMTP is empty) |
| `SENDER_EMAIL` | Email address OTP mails are sent from |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Optional: seed an admin user on first start |

### Real OTP email (Gmail SMTP + App Password) — recommended

This is the easy route: no Google Cloud project, no OAuth. You only need a
Gmail **App Password** for the sender account.

1. Open <https://myaccount.google.com> → **Security**.
2. Turn ON **2-Step Verification** (App Passwords need it).
3. Open <https://myaccount.google.com/apppasswords>.
4. App name: `InsightBoard` → **Create**. Google shows a 16-digit code
   like `abcd efgh ijkl mnop`.
5. Set the environment variables:
   - **Local:** copy `.env.example` to `.env`, set `SMTP_USER` to the sender
     Gmail address and `SMTP_PASS` to the 16-digit code (spaces are fine),
     then restart `npm run dev`.
   - **Vercel:** Project → **Settings → Environment Variables** → add
     `SMTP_USER` and `SMTP_PASS` → **Redeploy**.
6. Sign up with any real email address: the OTP now arrives in that inbox,
   and demo mode is off automatically.

Never commit `.env` or share the App Password in chat/code/GitHub. If the
password ever leaks, delete it on the App Passwords page and create a new one.

### Alternative: Gmail API OAuth

Only used when `SMTP_USER`/`SMTP_PASS` are empty:

1. Google Cloud Console: create a project and enable the **Gmail API**.
2. Create an OAuth client ID (Web application) → `CLIENT_ID`, `CLIENT_SECRET`.
3. Generate a refresh token for the sender account with the
   `https://www.googleapis.com/auth/gmail.send` scope → `REFRESH_TOKEN`.
4. Set `SENDER_EMAIL` to that Gmail address and restart / redeploy.

## Production build

```bash
npm run build
npm start
```

## Deploy on Vercel

`vercel.json` builds the Vite frontend and rewrites `/api/*` to the Express
app running as a Serverless Function (`api/index.ts`). Set the environment
variables above in Vercel → Project → Settings → Environment Variables.
For real production data set `DATABASE_URL` (PostgreSQL/Supabase), because
the serverless file system is temporary.

## Deploy the frontend on Firebase Hosting (backend stays on Vercel)

Firebase Hosting serves only static files, so the Express backend keeps
running on Vercel and the Firebase frontend calls it cross-origin. CORS on
the backend already allows `https://insightboard-app.web.app`.

```bash
# Build the frontend pointing at the Vercel backend
VITE_API_URL=https://insightboard-web-development-s-projects-f90c43ec.vercel.app npx vite build

# Deploy to Firebase Hosting (firebase.json is included)
npx firebase-tools login
npx firebase-tools deploy --only hosting --project insightboard-app
```

On Windows PowerShell set the variable first: `$env:VITE_API_URL="https://insightboard-web-development-s-projects-f90c43ec.vercel.app"`.

## API summary

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Status, database mode, email/demo mode |
| POST | `/api/auth/signup` | Create account, send OTP |
| POST | `/api/auth/verify-otp` | Verify OTP, receive token |
| POST | `/api/auth/resend-otp` | Send a new OTP |
| POST | `/api/auth/login` | Login with email + password |
| POST | `/api/auth/forgot-password` | Send password-reset OTP |
| POST | `/api/auth/reset-password` | Reset password with OTP |
| GET | `/api/auth/me` | Current user |
| GET/POST | `/api/datasources` | List / upload datasets |
| POST | `/api/query/execute` | Run a chart query |
| GET/POST/DELETE | `/api/dashboards` | Dashboard CRUD + sharing |
