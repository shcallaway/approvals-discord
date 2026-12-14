import { createHash, randomUUID } from "node:crypto";
import type { Ref } from "./gateway";
import { env, object, origin, remote, snowflake } from "./http";

export type Delivery = Ref & { channel: string; message: string };
const eventTtl = 24 * 3600 + 600;
const cardTtl = 7 * 24 * 3600;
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

async function redis(...args: (string | number)[]): Promise<unknown> {
	const response = await remote(origin("DELIVERY_REDIS_URL"), {
		method: "POST",
		headers: {
			authorization: `Bearer ${env("DELIVERY_REDIS_TOKEN")}`,
			"content-type": "application/json",
		},
		body: JSON.stringify(args),
	});
	if (!response.ok) throw new Error("Delivery store unavailable");
	const value: unknown = await response.json();
	if (!object(value) || !("result" in value) || value.error)
		throw new Error("Delivery store rejected command");
	return value.result;
}

export async function seen(
	subscription: string,
	event: string,
): Promise<boolean> {
	return (
		(await redis(
			"EXISTS",
			`approvals-discord:event:${digest([subscription, event])}`,
		)) === 1
	);
}

export async function acknowledge(
	subscription: string,
	event: string,
): Promise<void> {
	await redis(
		"SET",
		`approvals-discord:event:${digest([subscription, event])}`,
		"1",
		"EX",
		eventTtl,
	);
}

export async function loadCard(key: string): Promise<Delivery | null> {
	const data = await redis("GET", `approvals-discord:card:${key}`);
	if (data === null) return null;
	if (typeof data !== "string") throw new Error("Invalid delivery metadata");
	const card: Delivery = JSON.parse(data);
	if (
		!card ||
		(card.kind !== "request" && card.kind !== "batch") ||
		typeof card.id !== "string" ||
		typeof card.channel !== "string" ||
		!snowflake.test(card.channel) ||
		typeof card.message !== "string" ||
		!snowflake.test(card.message) ||
		cardKey(card) !== key
	)
		throw new Error("Invalid delivery metadata");
	return card;
}

export async function saveCard(key: string, card: Delivery): Promise<void> {
	await redis(
		"SET",
		`approvals-discord:card:${key}`,
		JSON.stringify(card),
		"EX",
		cardTtl,
	);
}

export async function withCardLock<T>(
	key: string,
	fn: () => Promise<T>,
): Promise<{ value: T } | null> {
	const lock = `approvals-discord:lock:${key}`;
	const owner = randomUUID();
	// Lease outlives the 30 s function; release only the lease we acquired.
	if ((await redis("SET", lock, owner, "NX", "EX", 45)) !== "OK") return null;
	try {
		return { value: await fn() };
	} finally {
		await redis(
			"EVAL",
			"if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) end return 0",
			1,
			lock,
			owner,
		).catch(() => undefined);
	}
}
