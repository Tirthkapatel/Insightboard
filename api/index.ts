// Vercel Serverless Function entry point.
// All /api/* requests are rewritten here (see vercel.json) and handled by
// the same Express app that runs locally with `npm run dev`.
export { default } from '../server.js';
