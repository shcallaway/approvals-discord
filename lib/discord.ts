import { buttonId, cardKey, type Delivery } from "./delivery";
import {
  needsPasskey,
  type Ref,
  type Resource,
  readApproval,
  statusOf,
} from "./gateway";
import { env, object, origin, remote, snowflake } from "./http";

const api = "https://discord.com/api/v10";
export const noMentions = { parse: [] };

async function bot(
  path: string,
  method: string,
  body?: unknown,
): Promise<Response> {
  return remote(`${api}${path}`, {
    method,
    headers: {
      authorization: `Bot ${env("DISCORD_BOT_TOKEN")}`,
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function text(s: string, limit: number): string {
  const plain = s
    .slice(0, limit * 2)
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .trim()
    .replace(/[\\`*_{}[\]()<>#+\-!|~]/g, "\\$&")
    .replace(/[.:@]/g, "$&\u200b");
  return plain.length > limit
    ? `${plain.slice(0, limit - 2).replace(/\\$/, "")}…`
    : plain || "Unknown";
}

function argumentText(value: unknown): string {
  if (value === undefined || value === null) return "";
  const raw = JSON.stringify(value);
  return raw === "{}" || raw === "[]" ? "" : text(raw, 270);
}

function pageLink(r: Resource): string {
  const base = origin("APPROVALS_WEB_ORIGIN");
  const url = new URL(r.url, base);
  if (url.origin !== base || url.username || url.password || url.hash)
    return base;
  return url.href.length <= 512 ? url.href : base;
}

const labels: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  executing: "Running",
  running: "Running",
  done: "Completed",
  partial: "Partially completed",
  failed: "Failed",
  denied: "Denied",
  expired: "Expired",
  skipped: "Skipped",
  shadow: "Not gated",
};
export const label = (status: string) => labels[status] ?? "Unavailable";

function detail(r: Resource): string {
  if (r.kind === "request") return argumentText(r.args_preview);
  return r.items
    .slice(0, 10)
    .map((item, i) => {
      const args = argumentText(item.args_preview);
      const note =
        item.note === undefined || item.note === null || item.note === ""
          ? ""
          : ` · ${text(item.note, 100)}`;
      const state = item.status === "pending" ? "" : ` · ${label(item.status)}`;
      return `${i + 1}. ${text(item.operation, 120)}${note}${state}${args === "" ? "" : `\n   ${args}`}`;
    })
    .join("\n");
}

export function canDecide(r: Resource): boolean {
  if (statusOf(r) !== "pending" || needsPasskey(r) || !buttonId.test(r.id))
    return false;
  if (r.kind === "request") return true;
  return r.items.length <= 10 && detail(r).length <= 3200;
}

function buttonsFor(r: Resource, status: string, requiresPage: boolean) {
  if (requiresPage)
    return [{ type: 2, style: 5, label: "Open page", url: pageLink(r) }];
  if (status !== "pending") return [];
  const ref = `${r.kind === "batch" ? "b" : "r"}:${r.id}`;
  return [
    {
      type: 2,
      style: 3,
      label: r.kind === "batch" ? "Approve all" : "Approve",
      custom_id: `ad:a:${ref}`,
    },
    { type: 2, style: 4, label: "Deny", custom_id: `ad:d:${ref}` },
  ];
}

function pageNote(r: Resource): string {
  return needsPasskey(r)
    ? "This request requires a passkey."
    : "Open the page to review this request.";
}

function render(resource: Resource | null, key: string) {
  if (!resource)
    return {
      embeds: [
        {
          title: "Approval unavailable",
          footer: { text: marker(key) },
          description: "This request is no longer available.",
        },
      ],
      components: [],
      allowed_mentions: noMentions,
    };
  const r = resource;
  const status = statusOf(r);
  const title = text(r.kind === "batch" ? r.title : r.operation, 240);
  const body = detail(r);
  const requiresPage = status === "pending" && !canDecide(r);
  const buttons = buttonsFor(r, status, requiresPage);
  const expires = Math.floor(Date.parse(r.expires_at) / 1000);
  const notes = [
    r.kind === "batch"
      ? `${r.item_count} ${r.item_count === 1 ? "operation" : "operations"}`
      : "",
    body.length > 3200 ? `${body.slice(0, 3200)}…` : body,
    r.kind === "batch" && r.items.length > 10
      ? `Showing 10 of ${r.item_count} operations.`
      : "",
    requiresPage ? pageNote(r) : "",
  ].filter((note) => note !== "");
  return {
    embeds: [
      {
        title,
        footer: { text: marker(key) },
        ...(notes.length > 0 ? { description: notes.join("\n\n") } : {}),
        fields: [
          {
            name: "Requested by",
            value: text(r.requested_by, 180),
            inline: true,
          },
          { name: "Expires", value: `<t:${expires}:f>`, inline: true },
          {
            name: "Status",
            value: `${label(status)}${r.decision_method === undefined || r.decision_method === null || r.decision_method === "" ? "" : ` · ${text(r.decision_method, 40)}`}`,
            inline: true,
          },
        ],
      },
    ],
    components: buttons.length > 0 ? [{ type: 1, components: buttons }] : [],
    allowed_mentions: noMentions,
  };
}

async function messageId(response: Response): Promise<string> {
  if (!response.ok) throw new Error("Discord write failed");
  const data: unknown = await response.json();
  if (!object(data) || typeof data.id !== "string" || !snowflake.test(data.id))
    throw new Error("Discord response has no ID");
  return data.id;
}

const marker = (key: string) => `Approval reference: ${key}`;

export function matchesCard(value: unknown, key: string): boolean {
  return (
    object(value) &&
    object(value.author) &&
    value.author.id === env("DISCORD_APPLICATION_ID", snowflake) &&
    Array.isArray(value.embeds) &&
    value.embeds.some(
      (embed: unknown) =>
        object(embed) &&
        object(embed.footer) &&
        embed.footer.text === marker(key),
    )
  );
}

async function ownerChannel(): Promise<string> {
  return messageId(
    await bot("/users/@me/channels", "POST", {
      recipient_id: env("DISCORD_OWNER_USER_ID", snowflake),
    }),
  );
}

function messageList(data: unknown): { id: string; raw: unknown }[] {
  if (!Array.isArray(data))
    throw new TypeError("Invalid Discord message history");
  const items: unknown[] = data;
  return items.map((raw) => {
    if (!object(raw) || typeof raw.id !== "string" || !snowflake.test(raw.id))
      throw new Error("Invalid Discord message history");
    return { id: raw.id, raw };
  });
}

async function findCard(
  channel: string,
  key: string,
): Promise<Delivery | null> {
  let before = "";
  for (let page = 0; page < 3; page++) {
    const response = await bot(
      `/channels/${channel}/messages?limit=100${before === "" ? "" : `&before=${before}`}`,
      "GET",
    );
    if (!response.ok) throw new Error("Discord message history unavailable");
    const messages = messageList(await response.json());
    const found = messages.find((m) => matchesCard(m.raw, key));
    if (found) return { channel, message: found.id };
    const oldest = messages[99];
    if (oldest === undefined) break;
    before = oldest.id;
  }
  return null;
}

export async function updateCard(
  key: string,
  resource: Resource | null,
  existing: Delivery,
): Promise<void> {
  const response = await bot(
    `/channels/${existing.channel}/messages/${existing.message}`,
    "PATCH",
    render(resource, key),
  );
  if (!response.ok && response.status !== 404)
    throw new Error("Discord edit failed");
}

export async function reconcile(ref: Ref): Promise<void> {
  const key = cardKey(ref);
  const channel = await ownerChannel();
  let delivery = await findCard(channel, key);
  const resource = await readApproval(ref);
  if (delivery) {
    await updateCard(key, resource, delivery);
  } else if (resource && statusOf(resource) === "pending") {
    const message = await messageId(
      await bot(`/channels/${channel}/messages`, "POST", {
        ...render(resource, key),
        nonce: key.slice(0, 25),
        enforce_nonce: true,
      }),
    );
    delivery = { channel, message };
  }
  // Repair a pending render that crossed a concurrent web or Discord decision.
  if (delivery && resource && statusOf(resource) === "pending") {
    const latest = await readApproval(ref);
    if (!latest || statusOf(latest) !== "pending")
      await updateCard(key, latest, delivery);
  }
}

export async function privateResult(
  app: string,
  token: string,
  content: string,
): Promise<void> {
  const response = await remote(
    `${api}/webhooks/${app}/${token}/messages/@original`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: noMentions }),
    },
  );
  if (!response.ok) throw new Error("Discord interaction reply failed");
}
