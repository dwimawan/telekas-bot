// Server-only REST client. Never log request headers or database response bodies.
async function request(path, { method = "GET", body, prefer } = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("Supabase server configuration missing");
  if (key.startsWith("sb_publishable_")) throw new Error("Backend requires a secret key");
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (!key.startsWith("sb_secret_")) headers.Authorization = `Bearer ${key}`;
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(`${url.replace(/\/$/, "")}/rest/v1/${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store", signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw Object.assign(new Error(`Storage request failed (${response.status})`), { status: response.status });
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
async function pages(path) {
  const rows = [];
  for (let offset = 0;;) {
    const page = await request(`${path}&limit=500&offset=${offset}`);
    rows.push(...page);
    if (!page.length) return rows;
    offset += page.length;
  }
}
module.exports = { request, pages };
