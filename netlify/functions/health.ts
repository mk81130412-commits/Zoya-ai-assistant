import { jsonResponse } from "./_gemini";

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }
  return jsonResponse({ ok: true, platform: "netlify" });
}
