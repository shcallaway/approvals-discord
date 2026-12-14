import { createHmac, timingSafeEqual } from "node:crypto";
import type { ApprovalNotification } from "approvals-protocol";
import { acknowledge, cardKey, seen, withCardLock } from "../lib/delivery";
import { reconcile } from "../lib/discord";
import { batchStates, identifier, requestStates } from "../lib/gateway";
import {
	decode,
	env,
	freshTimestamp,
	json,
	object,
	readBytes,
} from "../lib/http";

function notification(value: unknown): value is ApprovalNotification {
	if (
		!object(value) ||
		Object.keys(value).length !== 6 ||
		!identifier(value.event_id) ||
		!identifier(value.subscription_id) ||
		!identifier(value.id) ||
		(value.kind !== "request" && value.kind !== "batch") ||
		typeof value.status !== "string"
	)
		return false;
	if (value.event === "pending") return value.status === "pending";
	const states = value.kind === "batch" ? batchStates : requestStates;
	return (
		value.event === "changed" &&
		states.includes(value.status) &&
		!["pending", "shadow", "skipped"].includes(value.status)
	);
}

export async function POST(request: Request): Promise<Response> {
	const timestamp = request.headers.get("x-approvals-timestamp");
	const signature = request.headers.get("x-approvals-signature");
	if (
		!freshTimestamp(timestamp) ||
		!signature ||
		!/^v1=[a-f0-9]{64}$/.test(signature)
	)
		return json({ error: "invalid_signature" }, 401);
	try {
		const encoded = env("APPROVALS_WEBHOOK_SECRET", /^[A-Za-z0-9_-]{43}$/);
		const secret = Buffer.from(encoded, "base64url");
		if (secret.toString("base64url") !== encoded)
			throw new Error("Noncanonical webhook secret");
		let body: Buffer;
		try {
			body = await readBytes(request);
		} catch {
			return json({ error: "invalid_body" }, 400);
		}
		const mac = createHmac("sha256", secret)
			.update(`${timestamp}.`, "ascii")
			.update(body)
			.digest();
		if (!timingSafeEqual(mac, Buffer.from(signature.slice(3), "hex")))
			return json({ error: "invalid_signature" }, 401);
		let event: unknown;
		try {
			event = decode(body);
		} catch {
			return json({ error: "invalid_body" }, 400);
		}
		if (!notification(event))
			return json({ error: "invalid_notification" }, 400);
		if (event.subscription_id !== env("APPROVALS_SUBSCRIPTION_ID"))
			return json({ error: "invalid_subscription" }, 403);
		if (await seen(event.subscription_id, event.event_id))
			return json({ ok: true });
		const ref = { kind: event.kind, id: event.id };
		const result = await withCardLock(cardKey(ref), async () => {
			if (await seen(event.subscription_id, event.event_id)) return;
			await reconcile(ref);
			await acknowledge(event.subscription_id, event.event_id);
		});
		return result ? json({ ok: true }) : json({ error: "retry_delivery" }, 503);
	} catch {
		return json({ error: "retry_delivery" }, 503);
	}
}
