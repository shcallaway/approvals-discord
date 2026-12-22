import { waitUntil } from "@vercel/functions";

import { interact } from "../lib/interactions";

export function POST(request: Request): Promise<Response> {
  return interact(request, waitUntil);
}
