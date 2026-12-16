# Approvals Discord

Approvals Discord is a bot for reviewing agent requests in Discord DMs.

[![CI](https://github.com/shcallaway/approvals-discord/actions/workflows/ci.yml/badge.svg)](https://github.com/shcallaway/approvals-discord/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

```text
GET /health
200 OK
{"ok":true}
```

```sh
git clone https://github.com/shcallaway/approvals-discord.git
```

## Quick start

From the clone, start the HTTP server with Bun. The health check does not need a Discord or approvals account.

```sh
bun install --frozen-lockfile
PORT=8080 bun server.ts
```

## Usage

Run these against the local server:

| Command                                    | Response                                                   |
| ------------------------------------------ | ---------------------------------------------------------- |
| `curl -i http://localhost:8080/health`     | `200 OK`, `{"ok":true}`                                    |
| `curl -i http://localhost:8080/api/notify` | `405 Method Not Allowed`, `{"error":"method_not_allowed"}` |

## How it works

The bot reads the current request from an [Approvals Protocol server](https://github.com/shcallaway/approvals-protocol/tree/v0.2.0) after a signed notification and sends the configured approver a DM. The bot checks that decisions come from that approver on the original card. The approvals server owns policy and execution, and the first decision it commits wins.

## Limitations

- The bot handles one configured approver and uses HTTP, not the Discord Gateway.
- Requests that require a passkey and batches that do not fit in one card open in the web client.
- Cards outside the latest 300 DM messages may not update automatically.

## Configuration

| Variable                                                                                     | Purpose                                              |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY`, `DISCORD_OWNER_USER_ID`, `DISCORD_BOT_TOKEN` | Discord app credentials and the owner who can decide |
| `APPROVALS_API_ORIGIN`, `APPROVALS_WEB_ORIGIN`                                               | API and web client origins                           |
| `APPROVALS_APPROVER_KEY`, `APPROVALS_SUBSCRIPTION_ID`, `APPROVALS_WEBHOOK_SECRET`            | Approver access and signed notification delivery     |

See the [deployment guide](docs/deploy.md) for Railway or Vercel, subscription setup and backfill.

## Development

```sh
bun install --frozen-lockfile
bun run typecheck && bun run lint && bun run build
```

PRs welcome; open an issue first for big changes.

## Status

Experimental

---

Built by [Sherwood Callaway](https://sherwoodcallaway.com). [MIT licensed](LICENSE).
