import type {
  ApprovalBatch,
  ApprovalList,
  ApprovalRequest,
  BatchDecision,
  RequestDecision,
} from "@shcallaway/approvals-protocol";

import { env, object, origin, remote } from "./http";

export type Kind = "request" | "batch";
export type Ref = { kind: Kind; id: string };
export type Resource = ApprovalRequest | ApprovalBatch;
export type Decision = RequestDecision["decision"];

export const requestStates = [
  "shadow",
  "pending",
  "approved",
  "executing",
  "done",
  "failed",
  "denied",
  "expired",
  "skipped",
];
export const batchStates = [
  "pending",
  "running",
  "done",
  "partial",
  "failed",
  "denied",
  "expired",
];

export const identifier = (s: unknown): s is string =>
  typeof s === "string" &&
  s.length > 0 &&
  s.length <= 512 &&
  s !== "." &&
  s !== "..";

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
  const value: unknown = await response.json();
  if (
    !object(value) ||
    value.id !== ref.id ||
    value.kind !== ref.kind ||
    typeof value.requested_by !== "string" ||
    typeof value.url !== "string" ||
    typeof value.expires_at !== "string" ||
    !Number.isFinite(Date.parse(value.expires_at)) ||
    typeof value.passkey_required !== "boolean" ||
    typeof value.status !== "string"
  )
    throw new Error("Invalid gateway resource");
  if (ref.kind === "batch") {
    if (
      !batchStates.includes(value.status) ||
      typeof value.title !== "string" ||
      !Array.isArray(value.items) ||
      value.items.length !== value.item_count ||
      !value.items.every(
        (i) =>
          object(i) &&
          typeof i.operation === "string" &&
          typeof i.status === "string" &&
          typeof i.gated === "boolean" &&
          (i.strength === "any" || i.strength === "strong"),
      )
    )
      throw new Error("Invalid gateway batch");
  } else if (
    !requestStates.includes(value.status) ||
    value.batch_id !== null ||
    typeof value.operation !== "string"
  ) {
    throw new Error("Invalid standalone request");
  }
  return value as unknown as Resource;
}

export async function listPending(): Promise<Ref[]> {
  const response = await gateway("/requests?status=pending&limit=100");
  if (!response.ok) throw new Error("Gateway list unavailable");
  const list: ApprovalList = await response.json();
  if (!Array.isArray(list.requests) || !Array.isArray(list.batches))
    throw new TypeError("Invalid gateway list");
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
