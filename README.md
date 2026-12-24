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
| Auth | OTP by email (Gmail API), bcrypt, JWT |
| Charts | Recharts |

## Run locally (demo / viva)

```bash
npm install
npm run dev
```

Open http://localhost:3000

No email setup is needed for the demo: if the Gmail variables are empty, the
app runs in **demo mode** and shows the OTP on screen after signup. As soon as
the Gmail variables are filled, demo mode turns off and the OTP is only sent
by email.

## Environment variables

Copy `.env.example` to `.env` and fill what you need. Never commit `.env`.

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port (default 3000) |
| `APP_URL` | Public URL of the app (used in invite emails) |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Long random secrets for signing tokens |
| `DATABASE_URL` | Optional PostgreSQL connection string |
| `CLIENT_ID`, `CLIENT_SECRET`, `REFRESH_TOKEN` | Gmail API OAuth values for OTP email |
| `SENDER_EMAIL` | Email address OTP mails are sent from |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Optional: seed an admin user on first start |

### Real OTP email (Gmail API)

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
