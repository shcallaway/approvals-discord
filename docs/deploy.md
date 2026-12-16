# Deploy Approvals Discord

Back to the [README](../README.md).

A Discord DM client for [Approvals Protocol v0.2](https://github.com/shcallaway/approvals-protocol/tree/v0.2.0). The approvals server owns policy, decisions, and execution; Discord is a review surface. Both inbound routes are HTTP-only; the client does not connect to the Discord Gateway.

- `POST /api/notify` verifies the gateway's HMAC over the exact bytes, checks the subscription ID, and re-reads the current resource. Retries and out-of-order notifications update the same message; settled cards lose their buttons.
- `POST /api/interactions` verifies Discord's Ed25519 signature over the exact bytes. It accepts decisions only from the configured owner acting on the original DM card. The first gateway decision wins. Passkey-required items and batches too large to review in one card link to the web client instead.
- No separate store. The client looks for its own card in the latest 300 owner DM messages using a stable reference in the embed footer. The footer survives when buttons are removed or replaced with a link. An enforced Discord nonce suppresses concurrent sends. Retries re-read the gateway and can only render the current state; the gateway arbitrates racing decisions. Cards older than the scan window may not update automatically, but any old button still checks current state at the gateway.

## Deploy

Deploy the Dockerfile to Railway or use the Vercel functions with Node.js 24 and Bun. Route Railway traffic to its assigned `PORT` and use `GET /health` for deploy monitoring. Expose only the intended production endpoint. Use one dedicated private Discord application with no default install link. Add it to a server it shares with the configured approver so it can send DMs. Keep credentials production-only and out of source, shell arguments, chat, build output, and logs.

| Environment variable        | Purpose                                                     |
| --------------------------- | ----------------------------------------------------------- |
| `DISCORD_APPLICATION_ID`    | Discord application ID                                      |
| `DISCORD_PUBLIC_KEY`        | Discord application's hex Ed25519 public key                |
| `DISCORD_OWNER_USER_ID`     | Exact Discord user ID allowed to decide                     |
| `DISCORD_BOT_TOKEN`         | Dedicated Discord application bot token                     |
| `APPROVALS_API_ORIGIN`      | HTTPS gateway origin, without path                          |
| `APPROVALS_WEB_ORIGIN`      | HTTPS approvals page origin, without path                   |
| `APPROVALS_APPROVER_KEY`    | Expiring account-scoped key with server-set `discord` label |
| `APPROVALS_SUBSCRIPTION_ID` | Gateway subscription ID for this deployment                 |
| `APPROVALS_WEBHOOK_SECRET`  | Unpadded base64url subscription signing secret              |

Register the production `/api/notify` callback using a separate management credential. Provision its returned signing secret and the separately issued approver key directly into the production environment on a trusted host. Neither key can manage the subscription. Deploy again after environment changes. After the subscription is active, run `bun scripts/reconcile.ts` once from a trusted runtime with the application's environment injected to backfill pending cards.

Run `bun scripts/discord-setup.ts` with the matching Discord token, public key, application ID, `DISCORD_GUILD_ID`, and `DISCORD_CLIENT_ORIGIN` injected into the process environment. It verifies that the bot is in the expected server, checks that the public interactions route rejects unsigned requests, sets the endpoint through Discord's API, and reads it back. In the Railway image, the same commands are `bun scripts/reconcile.js` and `bun scripts/discord-setup.js`. Do not export secrets to a file to run the tools.

## Verify

```sh
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun run build
```

On the production deployment, submit a harmless gated operation. Confirm the pending DM, approve as the owner, then check the gateway's `decision_method` and final status alongside the updated card. Clean up the scratch result. Verify separately that a non-owner receives a private refusal, a web decision wins over a stale tap, and a passkey-required approval has only the web link.
