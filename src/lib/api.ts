// API base URL. Empty by default: the frontend calls relative /api/* paths,
// which works when the backend runs on the same origin (Vercel, local dev).
// For a frontend hosted elsewhere (e.g. Firebase Hosting at
// insightboard-app.web.app), build with VITE_API_URL set to the backend
// origin, e.g. VITE_API_URL=https://insightboard-web-development-s-projects-f90c43ec.vercel.app
export const API_BASE: string = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';
