// Vercel Serverless Function entry point.
// All /api/* requests are rewritten here (see vercel.json) and handled by
// the same Express app that runs locally with `npm run dev`.
// The dynamic import is wrapped so a startup failure returns a readable
// JSON error instead of Vercel's generic FUNCTION_INVOCATION_FAILED page.
let handlerPromise: Promise<any> | null = null;

export default async function handler(req: any, res: any) {
  try {
    if (!handlerPromise) {
      handlerPromise = import('../server.js').then((m) => m.default);
    }
    const serverHandler = await handlerPromise;
    return serverHandler(req, res);
  } catch (err: any) {
    handlerPromise = null;
    console.error('API startup error:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({
      error: 'API failed to start',
      detail: String(err?.message || err),
    }));
  }
}
