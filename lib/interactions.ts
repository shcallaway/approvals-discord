import { createPublicKey, verify } from "node:crypto";

import { cardKey, type Delivery } from "./delivery";
import {
  canDecide,
  label,
  matchesCard,
  noMentions,
  privateResult,
  updateCard,
} from "./discord";
import { decide, type Ref, readApproval, statusOf } from "./gateway";
import {
  decode,
  env,
  freshTimestamp,
  json,
  object,
  readBytes,
  snowflake,
} from "./http";

function acknowledge(content: string): Response {
  return json({
    type: 4,
    data: { content, flags: 64, allowed_mentions: noMentions },
  });
}

async function resolveTap(
  ref: Ref,
  action: string,
  delivery: Delivery,
): Promise<string> {
  const current = await readApproval(ref);
  let accepted = false;
  let attempted = false;
  if (current && canDecide(current)) {
    attempted = true;
    try {
      accepted = await decide(current, action === "a" ? "approved" : "denied");
    } catch {
      /* A lost response is not safe to retry. Re-read below. */
    }
  }
  const latest = attempted ? await readApproval(ref) : current;
  await updateCard(cardKey(ref), latest, delivery);
  if (!latest) return "This approval is no longer available.";
  const status = statusOf(latest);
  if (status !== "pending")
    return `${label(status)}${accepted ? "." : " before this tap was confirmed."}`;
  if (!canDecide(latest))
    return "Open the approvals page to decide this request.";
  return accepted
    ? "Decision accepted. The card will update when the gateway reports the result."
    : "The gateway did not confirm a decision. Check the card before trying again.";
}

export async function interact(
  request: Request,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  const timestamp = request.headers.get("x-signature-timestamp");
  const signature = request.headers.get("x-signature-ed25519");
  const invalid = () => json({ error: "invalid_signature" }, 401);
  if (
    !freshTimestamp(timestamp) ||
    !signature ||
    !/^[a-fA-F0-9]{128}$/.test(signature)
  )
    return invalid();
  let value: unknown;
  try {
    const raw = await readBytes(request);
    const publicKey = createPublicKey({
      key: Buffer.from(
        `302a300506032b6570032100${env("DISCORD_PUBLIC_KEY", /^[a-fA-F0-9]{64}$/)}`,
        "hex",
      ),
      format: "der",
      type: "spki",
    });
    if (
      !verify(
        null,
        Buffer.concat([Buffer.from(timestamp, "ascii"), raw]),
        publicKey,
        Buffer.from(signature, "hex"),
      )
    )
      return invalid();
    value = decode(raw);
  } catch {
    return invalid();
  }
  if (!object(value)) return json({ error: "invalid_interaction" }, 400);
  if (value.type === 1) return json({ type: 1 });
  const app = env("DISCORD_APPLICATION_ID", snowflake);
  if (value.application_id !== app)
    return json({ error: "invalid_interaction" }, 400);
  if (value.type !== 3)
    return acknowledge("This interaction is not supported.");
  const user = object(value.member) ? value.member.user : value.user;
  if (!object(user) || user.id !== env("DISCORD_OWNER_USER_ID", snowflake))
    return acknowledge("Only the configured approver can use these buttons.");
  const channel = object(value.channel) ? value.channel.id : value.channel_id;
  const message = object(value.message) ? value.message.id : undefined;
  const component =
    object(value.data) &&
    value.data.component_type === 2 &&
    typeof value.data.custom_id === "string"
      ? /^ad:([ad]):([br]):([A-Za-z0-9_-]{1,93})$/.exec(value.data.custom_id)
      : null;
  const token = value.token;
  const author = object(value.message) ? value.message.author : undefined;
  if (
    value.guild_id ||
    !object(author) ||
    author.id !== app ||
    !component?.[1] ||
    !component[3] ||
    typeof channel !== "string" ||
    !snowflake.test(channel) ||
    typeof message !== "string" ||
    !snowflake.test(message) ||
    typeof token !== "string" ||
    !/^[A-Za-z0-9_.-]{1,512}$/.test(token)
  )
    return acknowledge("This approval button is not active here.");
  const ref: Ref = {
    kind: component[2] === "b" ? "batch" : "request",
    id: component[3],
  };
  if (!matchesCard(value.message, cardKey(ref)))
    return acknowledge("This approval button is not active here.");
  waitUntil(
    resolveTap(ref, component[1], { channel, message })
      .catch(
        () =>
          "Could not confirm the latest approval status. Check the approvals page before retrying.",
      )
      .then((content) => privateResult(app, token, content))
      .catch(() => undefined),
  );
  return json({ type: 5, data: { flags: 64 } });
}
