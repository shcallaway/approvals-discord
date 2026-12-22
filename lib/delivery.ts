import { createHash } from "node:crypto";

import type { Ref } from "./gateway";
import { env, snowflake } from "./http";

export type Delivery = { channel: string; message: string };
export const buttonId = /^[A-Za-z0-9_-]{1,93}$/;
export const digest = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("base64url");

export function cardKey({ kind, id }: Ref): string {
  return digest([
    env("DISCORD_APPLICATION_ID", snowflake),
    env("DISCORD_OWNER_USER_ID", snowflake),
    kind,
    id,
  ]);
}
