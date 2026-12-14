import { cardKey, type Delivery, loadCard, saveCard } from "./delivery";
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
			return `${i + 1}. ${text(item.operation, 120)}${item.note ? ` · ${text(item.note, 100)}` : ""}${item.status === "pending" ? "" : ` · ${label(item.status)}`}${args ? `\n   ${args}` : ""}`;
		})
		.join("\n");
}

export function canDecide(r: Resource): boolean {
	if (statusOf(r) !== "pending" || needsPasskey(r)) return false;
	if (r.kind === "request") return true;
	return r.items.length <= 10 && detail(r).length <= 3200;
}

function render(resource: Resource | null, key: string) {
	if (!resource)
		return {
			embeds: [
				{
					title: "Approval unavailable",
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
	const buttons = requiresPage
		? [{ type: 2, style: 5, label: "Open page", url: pageLink(r) }]
		: status === "pending"
			? [
					{
						type: 2,
						style: 3,
						label: r.kind === "batch" ? "Approve all" : "Approve",
						custom_id: `ad:a:${key}`,
					},
					{ type: 2, style: 4, label: "Deny", custom_id: `ad:d:${key}` },
				]
			: [];
	const expires = Math.floor(Date.parse(r.expires_at) / 1000);
	const notes = [
		r.kind === "batch"
			? `${r.item_count} ${r.item_count === 1 ? "operation" : "operations"}`
			: "",
		body.length > 3200 ? `${body.slice(0, 3200)}…` : body,
		r.kind === "batch" && r.items.length > 10
			? `Showing 10 of ${r.item_count} operations.`
			: "",
		requiresPage
			? needsPasskey(r)
				? "This request requires a passkey."
				: "Open the page to review the full batch."
			: "",
	].filter(Boolean);
	return {
		embeds: [
			{
				title,
				...(notes.length ? { description: notes.join("\n\n") } : {}),
				fields: [
					{
						name: "Requested by",
						value: text(r.requested_by, 180),
						inline: true,
					},
					{ name: "Expires", value: `<t:${expires}:f>`, inline: true },
					{
						name: "Status",
						value: `${label(status)}${r.decision_method ? ` · ${text(r.decision_method, 40)}` : ""}`,
						inline: true,
					},
				],
			},
		],
		components: buttons.length ? [{ type: 1, components: buttons }] : [],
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

export async function updateCard(
	key: string,
	ref: Ref,
	resource: Resource | null,
	existing: Delivery | null,
): Promise<void> {
	const data = render(resource, key);
	if (existing) {
		const response = await bot(
			`/channels/${existing.channel}/messages/${existing.message}`,
			"PATCH",
			data,
		);
		if (response.ok) return;
		if (response.status !== 404) throw new Error("Discord edit failed");
	}
	if (!resource || statusOf(resource) !== "pending") return;
	const channel = await messageId(
		await bot("/users/@me/channels", "POST", {
			recipient_id: env("DISCORD_OWNER_USER_ID", snowflake),
		}),
	);
	const message = await messageId(
		await bot(`/channels/${channel}/messages`, "POST", {
			...data,
			nonce: key.slice(0, 25),
			enforce_nonce: true,
		}),
	);
	await saveCard(key, { ...ref, channel, message });
}

export async function reconcile(ref: Ref): Promise<void> {
	const key = cardKey(ref);
	const resource = await readApproval(ref);
	await updateCard(key, ref, resource, await loadCard(key));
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
