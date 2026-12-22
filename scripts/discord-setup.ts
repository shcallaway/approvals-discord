import { env, object, origin, remote, snowflake } from "../lib/http";

class SetupError extends Error {}

async function main() {
  const api = "https://discord.com/api/v10";
  const appId = env("DISCORD_APPLICATION_ID", snowflake);
  const guildId = env("DISCORD_GUILD_ID", snowflake);
  const botToken = env("DISCORD_BOT_TOKEN");
  const endpoint = `${origin("DISCORD_CLIENT_ORIGIN")}/api/interactions`;
  const publicKey = env("DISCORD_PUBLIC_KEY", /^[a-fA-F0-9]{64}$/);
  const authorization = `Bot ${botToken}`;
  const request = (path: string, init?: RequestInit) =>
    remote(`${api}${path}`, {
      ...init,
      headers: { authorization, "content-type": "application/json" },
    });
  const getApp = async () => {
    const response = await request("/applications/@me");
    if (!response.ok) throw new SetupError("Discord app lookup failed");
    const app: unknown = await response.json();
    if (
      !object(app) ||
      app.id !== appId ||
      app.verify_key !== publicKey ||
      app.bot_public !== false ||
      Boolean(app.custom_install_url) ||
      Boolean(app.install_params)
    )
      throw new SetupError(
        "Discord app identity or installation settings do not match",
      );
    return app;
  };
  const app = await getApp();
  const user = await request("/users/@me");
  const bot: unknown = user.ok ? await user.json() : null;
  if (
    !object(bot) ||
    typeof bot.id !== "string" ||
    !snowflake.test(bot.id) ||
    bot.id !== appId
  )
    throw new SetupError("Discord bot identity could not be verified");
  const membership = await request(`/guilds/${guildId}/members/${bot.id}`);
  if (!membership.ok)
    throw new SetupError("Discord bot membership could not be verified");
  const unsigned = await remote(endpoint, { method: "POST", body: "{}" });
  if (unsigned.status !== 401)
    throw new SetupError(
      "Production endpoint did not reject an unsigned interaction",
    );
  if (app.interactions_endpoint_url !== endpoint) {
    const updated = await request("/applications/@me", {
      method: "PATCH",
      body: JSON.stringify({ interactions_endpoint_url: endpoint }),
    });
    if (!updated.ok)
      throw new SetupError("Discord rejected the interaction endpoint");
  }
  if ((await getApp()).interactions_endpoint_url !== endpoint)
    throw new SetupError("Discord did not retain the interaction endpoint");
  console.info(
    "Verified private app, server membership, and registered interaction endpoint.",
  );
}

main().catch((error: unknown) => {
  // A fetch error can contain a URL or headers. Never dump provider errors.
  if (error instanceof SetupError) {
    console.error(error.message);
  } else {
    console.error("Discord setup failed.");
  }
  process.exitCode = 1;
});
