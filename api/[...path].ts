// Vercel Serverless Function catch-all entry point.
// Every /api/* request is handled by the same Express app that runs
// locally with `npm run dev` (see server.ts).
export { default } from '../server.js';
