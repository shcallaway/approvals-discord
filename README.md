# Approvals Discord

A Discord DM client for [Approvals Protocol v0.2](https://github.com/shcallaway/approvals-protocol/tree/v0.2.0). The approvals server owns policy, decisions, and execution; Discord is a review surface. Both inbound routes are HTTP-only Vercel functions.

- `POST /api/notify` verifies the gateway's HMAC over the exact bytes, checks the subscription ID, and re-reads the current resource. Retries and out-of-order notifications update the same message; settled cards lose their buttons.
- `POST /api/interactions` verifies Discord's Ed25519 signature over the exact bytes. It accepts decisions only from the configured owner acting on the original DM card. The first gateway decision wins. Passkey-required items and batches too large to review in one card link to the web client instead.
- A Redis REST store keeps only webhook delivery receipts, locks, and delivery references (resource, channel, and message IDs). It does not keep approval status, request contents, or decisions. Receipts expire after 24 hours and 10 minutes, and card references after seven days. Discord's enforced nonce also guards short retries if a send succeeds before its reference is saved. A crash between those two writes can still duplicate a card after the Discord nonce window; only the tracked card can decide, and the gateway remains authoritative.

## Deploy

Deploy to Vercel with Node.js 24 and Bun. Restrict the application's public reach to the intended production alias; keep generated deployment URLs protected. Use one dedicated private Discord application with no default install link. Add it to a server it shares with the configured approver so it can send DMs. Keep credentials production-only and out of source, shell arguments, chat, build output, and logs.

| Environment variable        | Purpose                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------- |
| `DISCORD_APPLICATION_ID`    | Discord application ID                                                              |
| `DISCORD_PUBLIC_KEY`        | Discord application's hex Ed25519 public key                                        |
| `DISCORD_OWNER_USER_ID`     | Exact Discord user ID allowed to decide                                             |
| `DISCORD_BOT_TOKEN`         | Dedicated Discord application bot token                                             |
| `APPROVALS_API_ORIGIN`      | HTTPS gateway origin, without path                                                  |
| `APPROVALS_WEB_ORIGIN`      | HTTPS approvals page origin, without path                                           |
| `APPROVALS_APPROVER_KEY`    | Expiring account-scoped key with server-set `discord` label                         |
| `APPROVALS_SUBSCRIPTION_ID` | Gateway subscription ID for this deployment                                         |
| `APPROVALS_WEBHOOK_SECRET`  | Unpadded base64url subscription signing secret                                      |
| `DELIVERY_REDIS_URL`        | HTTPS Redis REST origin (Upstash-compatible, with atomic `SET NX EX` and `EVAL`)    |
| `DELIVERY_REDIS_TOKEN`      | Write token for the delivery metadata store; isolate it from other application data |

Register the production `/api/notify` callback using a separate management credential. Provision its returned signing secret and the separately issued approver key directly into the Vercel environment on a trusted host. Neither key can manage the subscription. Deploy again after environment changes. After the subscription is active, run `bun scripts/reconcile.ts` once from a trusted runtime with the application's environment injected to backfill pending cards.

Run `bun scripts/discord-setup.ts` with the matching Discord token, public key, application ID, `DISCORD_GUILD_ID`, and `DISCORD_CLIENT_ORIGIN` injected into the process environment. It verifies that the bot is in the expected server, checks that the public interactions route rejects unsigned requests, sets the endpoint through Discord's API, and reads it back. Do not export Vercel secrets to a file just to run the tools.

## Verify

```sh
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun run build
```

On the production deployment, submit a harmless gated operation. Confirm the pending DM, approve as the owner, then check the gateway's `decision_method` and final status alongside the updated card. Clean up the scratch result. Verify separately that a non-owner receives a private refusal, a web decision wins over a stale tap, and a passkey-required approval has only the web link.
