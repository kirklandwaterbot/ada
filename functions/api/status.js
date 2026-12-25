import { fetchMtaEquipmentStatus } from "../../src/lib/mta-equipment-status.mjs";

// Cache only validated public data. Ignore query strings and user headers.
export async function onRequestGet({ request, waitUntil }) {
  const key = new Request(new URL("/api/status", request.url));
  const cached = await caches.default.match(key);
  if (cached) return cached;
  try {
    const snapshot = await fetchMtaEquipmentStatus();
    const response = Response.json(snapshot, {
      headers: { "Cache-Control": "public, max-age=300" },
    });
    waitUntil(caches.default.put(key, response.clone()));
    return response;
  } catch {
    return Response.json({ error: "MTA feed unavailable" }, {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
  }
}
