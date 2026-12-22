import { POST as notify } from "./api/notify";
import { json } from "./lib/http";
import { interact } from "./lib/interactions";

Bun.serve({
  port: Number(process.env.PORT ?? 8080),
  hostname: "0.0.0.0",
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/health" && request.method === "GET")
      return json({ ok: true });
    if (pathname !== "/api/notify" && pathname !== "/api/interactions")
      return json({ error: "not_found" }, 404);
    if (request.method !== "POST")
      return json({ error: "method_not_allowed" }, 405);
    try {
      return pathname === "/api/notify"
        ? await notify(request)
        : await interact(request, (task) => {
            task.catch(() => undefined);
          });
    } catch {
      return json({ error: "service_unavailable" }, 503);
    }
  },
});
