import type {
  BatchDecision,
  RequestDecision,
} from "@shcallaway/approvals-protocol";
import { z } from "zod";

import { env, origin, remote } from "./http";

export type Kind = "request" | "batch";
export type Ref = { kind: Kind; id: string };
export type Decision = RequestDecision["decision"];

export const requestStatus = z.enum([
  "shadow",
  "pending",
  "approved",
  "executing",
  "done",
  "failed",
  "denied",
  "expired",
  "skipped",
]);
export const batchStatus = z.enum([
  "pending",
  "running",
  "done",
  "partial",
  "failed",
  "denied",
  "expired",
]);

export const identifier = (s: unknown): s is string =>
  typeof s === "string" &&
  s.length > 0 &&
  s.length <= 512 &&
  s !== "." &&
  s !== "..";

const expiresAt = z.string().refine((v) => Number.isFinite(Date.parse(v)));
const common = {
  id: z.string(),
  requested_by: z.string(),
  url: z.string(),
  expires_at: expiresAt,
  passkey_required: z.boolean(),
  decision_method: z.string().nullish(),
};
const requestSchema = z.object({
  ...common,
  kind: z.literal("request"),
  status: requestStatus,
  batch_id: z.null(),
  operation: z.string(),
  args_preview: z.unknown(),
});
const batchItemSchema = z.object({
  operation: z.string(),
  note: z.string().nullish(),
  status: z.string(),
  gated: z.boolean(),
  request_id: z.string().nullish(),
  strength: z.enum(["any", "strong"]),
  args_preview: z.unknown(),
});
const batchSchema = z
  .object({
    ...common,
    kind: z.literal("batch"),
    status: batchStatus,
    title: z.string(),
    item_count: z.number(),
    items: z.array(batchItemSchema),
  })
  .refine((batch) => batch.items.length === batch.item_count);
const resourceSchema = z.union([requestSchema, batchSchema]);
const listSchema = z.object({
  requests: z.array(
    z.object({
      kind: z.literal("request"),
      id: z.string(),
      batch_id: z.string().nullish(),
    }),
  ),
  batches: z.array(z.object({ kind: z.literal("batch"), id: z.string() })),
});

export type Resource = z.infer<typeof resourceSchema>;

export function statusOf(resource: Resource): string {
  return resource.status === "pending" &&
    Date.parse(resource.expires_at) <= Date.now()
    ? "expired"
    : resource.status;
}

export function needsPasskey(resource: Resource): boolean {
  return (
    resource.passkey_required ||
    (resource.kind === "batch" &&
      resource.items.some((item) => item.gated && item.strength === "strong"))
  );
}

function resourcePath({ kind, id }: Ref): string {
  if (!identifier(id)) throw new Error("Invalid approval reference");
  return `/${kind === "request" ? "requests" : "batches"}/${encodeURIComponent(id)}`;
}

function gateway(
  path: string,
  decision?: RequestDecision | BatchDecision,
): Promise<Response> {
  return remote(`${origin("APPROVALS_API_ORIGIN")}/approvals/api/v1${path}`, {
    method: decision ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${env("APPROVALS_APPROVER_KEY")}`,
      ...(decision ? { "content-type": "application/json" } : {}),
    },
    body: decision ? JSON.stringify(decision) : undefined,
  });
}

export async function readApproval(ref: Ref): Promise<Resource | null> {
  const response = await gateway(resourcePath(ref));
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) throw new Error("Gateway detail unavailable");
  const parsed = resourceSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("Invalid gateway resource");
  const resource = parsed.data;
  if (resource.id !== ref.id || resource.kind !== ref.kind)
    throw new Error("Invalid gateway resource");
  return resource;
}

export async function listPending(): Promise<Ref[]> {
  const response = await gateway("/requests?status=pending&limit=100");
  if (!response.ok) throw new Error("Gateway list unavailable");
  const parsed = listSchema.safeParse(await response.json());
  if (!parsed.success) throw new TypeError("Invalid gateway list");
  const list = parsed.data;
  return [
    ...list.requests.filter((r) => r.batch_id === null),
    ...list.batches,
  ].map(({ kind, id }) => ({ kind, id }));
}

export async function decide(
  resource: Resource,
  decision: Decision,
): Promise<boolean> {
  if (statusOf(resource) !== "pending" || needsPasskey(resource)) return false;
  const input: BatchDecision = { decision };
  if (resource.kind === "batch" && decision === "approved") {
    const ids = resource.items.filter((i) => i.gated).map((i) => i.request_id);
    if (
      !ids.length ||
      ids.length > 200 ||
      !ids.every(identifier) ||
      new Set(ids).size !== ids.length
    )
      throw new Error("Invalid gated selection");
    input.itemIds = ids;
  }
  const response = await gateway(`${resourcePath(resource)}/decision`, input);
  if (response.ok) return true;
  if (
    response.status === 409 ||
    response.status === 403 ||
    response.status === 410
  )
    return false;
  throw new Error("Gateway decision unavailable");
}
