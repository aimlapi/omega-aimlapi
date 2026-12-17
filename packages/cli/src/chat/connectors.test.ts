import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildMcpAuthorizeUrl, resolveMcpOAuthProvider } from "./mcp-oauth.js";
import {
  CONNECTOR_CATALOG,
  connectorById,
  connectorByConfiguredName,
  connectorIdForConfiguredName,
  connectorIdForToolName,
  connectorServerEntry,
  connectorCatalogWithStatus,
  addConnector,
  WITHDRAWN_CONNECTORS,
  withdrawnConnector
} from "./connectors.js";

describe("CONNECTOR_CATALOG integrity", () => {
  it("every entry is a real, addable MCP server (has command or url) with unique id", () => {
    const ids = new Set<string>();
    for (const c of CONNECTOR_CATALOG) {
      expect(c.id, `${c.id} unique`).not.toBe("");
      expect(ids.has(c.id)).toBe(false);
      ids.add(c.id);
      const hasTransport = typeof c.server.command === "string" || typeof c.server.url === "string";
      expect(hasTransport, `${c.id} has a transport`).toBe(true);
    }
  });

  it("keeps the vendor-published messaging connectors, each on its vendor's own server", () => {
    const messaging = CONNECTOR_CATALOG.filter((c) => c.category === "messaging").map((c) => c.id);
    expect(messaging).toEqual(["feishu", "line", "sms", "dingtalk", "buffer"]);
    expect(connectorById("feishu")!.server.args).toContain("@larksuiteoapi/lark-mcp");
    expect(connectorById("line")!.server.args).toContain("@line/line-bot-mcp-server");
    expect(connectorById("sms")!.server.args).toContain("@twilio-alpha/mcp");
    expect(connectorById("dingtalk")!.server.args).toContain("dingtalk-mcp");
    expect(connectorById("buffer")!.server).toEqual({ url: "https://mcp.buffer.com/mcp", authTokenEnv: "BUFFER_API_KEY" });
    expect(connectorById("notion")!.server.args).toContain("@notionhq/notion-mcp-server");
    // Slack's record does not prove a public client can sign in without a secret: no recipe.
    expect(connectorById("slack")).toBeUndefined();
    expect(withdrawnConnector("slack")).toEqual({ id: "slack", label: "Slack", reason: "sign-in", detail: "the shared catalog's record does not prove the vendor lets a person register a client without a secret, while `omega mcp login` sends no client secret" });
  });

  it("the apps of bundle 2026.11.16.2 the catalog lists are recipes from their own records", () => {
    // Bundle additions follow the ten kept recipes and the inline aimlapi recipe, in their generated order.
    expect(CONNECTOR_CATALOG.slice(11).map((c) => c.id)).toEqual([
      "airtable", "apify", "assemblyai", "atlassian", "aws", "bannerbear", "baseten", "better-stack", "bland-ai",
      "brevo", "brex", "bright-data", "browserless", "buffer", "buildkite", "checkly", "circleci",
      "cloudflare", "cockroachdb-cloud", "context7-remote", "crisp", "cronitor", "diffbot", "digitalocean",
      "easypost", "firecrawl", "fireflies-api-key", "fivetran", "google-analytics-local", "hcp-terraform",
      "honeycomb", "hugging-face", "incident-io", "jam-dev", "jina-ai", "kagi", "klaviyo", "linkup",
      "mailchimp", "medusa", "meta-ads", "microsoft-azure", "mistral-ai", "monday-com", "motherduck", "neon", "northflank",
      "orb", "oxylabs", "paddle", "parallel-search", "parallel-task", "paypal", "perplexity", "planetscale", "posthog",
      "pulumi", "render", "resend", "retell-ai", "rootly", "sanity", "scraperapi", "semgrep", "serpapi",
      "spider-cloud", "square-local", "storyblok", "stripe", "superhuman-docs", "teamwork-com", "telnyx", "ticktick",
      "tinybird", "todoist-local", "typefully", "upstash", "uptimerobot", "vapi", "weights-and-biases",
      "wrike", "x-twitter", "xata", "you-com", "zapier"
    ]);
    // Close's record does not prove a public client can sign in without a secret: no recipe.
    expect(connectorById("close")).toBeUndefined();
    expect(withdrawnConnector("close")).toBeUndefined();
    for (const id of ["airtable"]) {
      const c = connectorById(id)!;
      expect(c.auth, id).toBe("oauth");
      expect(c.publisher, id).toBe("vendor");
      expect(c.setupNote, id).toContain(`omega mcp login ${id}`);
      expect(c.setupNote, id).not.toContain("<URL>");
    }
    // Atlassian is relisted through its service-account key, not its self-registering OAuth record.
    expect(connectorById("atlassian")).toEqual({
      id: "atlassian",
      label: "Jira and Confluence",
      category: "dev",
      summary: "Jira issues and Confluence pages.",
      auth: "api_key",
      requiresEnv: ["ATLASSIAN_API_KEY"],
      setupNote: "an API key of an Atlassian service account. Your organization admin must enable API token authentication for Rovo MCP.",
      server: { url: "https://mcp.atlassian.com/v2/mcp?tools=all", authTokenEnv: "ATLASSIAN_API_KEY" },
      publisher: "vendor"
    });
    expect(connectorById("atlassian-rovo-mcp")).toBeUndefined();
    expect(connectorById("stripe")).toMatchObject({ auth: "api_key", requiresEnv: ["STRIPE_API_KEY"], server: { url: "https://mcp.stripe.com", authTokenEnv: "STRIPE_API_KEY" } });
  });

  it("batch 2 stdio recipes keep the user's environment placeholders, never hosted sign-in", () => {
    const expected = [
      {
        id: "aws",
        label: "Amazon Web Services",
        category: "productivity",
        summary: "Access AWS services through AWS's hosted MCP server using a local SigV4-signing proxy.",
        auth: "api_key",
        requiresEnv: ["AWS_PROFILE", "AWS_REGION"],
        server: {
          command: "uvx",
          args: ["mcp-proxy-for-aws-cli@latest", "https://aws-mcp.us-east-1.api.aws/mcp"],
          env: { AWS_PROFILE: "", AWS_REGION: "" }
        },
        publisher: "vendor"
      },
      {
        id: "microsoft-azure",
        label: "Microsoft Azure",
        category: "productivity",
        summary: "Interact with Azure resources through Microsoft's local MCP server.",
        auth: "api_key",
        requiresEnv: ["AZURE_SUBSCRIPTION_ID", "AZURE_TOKEN_CREDENTIALS"],
        server: {
          command: "npx",
          args: ["-y", "@azure/mcp@latest", "server", "start"],
          env: { AZURE_SUBSCRIPTION_ID: "", AZURE_TOKEN_CREDENTIALS: "" }
        },
        publisher: "vendor"
      },
      {
        id: "paypal",
        label: "PayPal",
        category: "productivity",
        summary: "Process payments for mobile and web applications with PayPal.",
        auth: "api_key",
        requiresEnv: ["PAYPAL_ACCESS_TOKEN", "PAYPAL_ENVIRONMENT"],
        server: {
          command: "npx",
          args: ["-y", "@paypal/mcp", "--tools=all"],
          env: { PAYPAL_ACCESS_TOKEN: "", PAYPAL_ENVIRONMENT: "" }
        },
        publisher: "vendor"
      },
      {
        id: "square-local",
        label: "Square",
        category: "productivity",
        summary: "Payments, orders, catalog, customers and invoices for a Square seller.",
        auth: "api_key",
        requiresEnv: ["ACCESS_TOKEN", "SANDBOX"],
        server: {
          command: "npx",
          args: ["square-mcp-server", "start"],
          env: { ACCESS_TOKEN: "", SANDBOX: "" }
        },
        publisher: "vendor"
      }
    ];
    for (const recipe of expected) {
      const connector = connectorById(recipe.id)!;
      expect(connector, recipe.id).toEqual(recipe);
      expect(connectorServerEntry(connector), recipe.id).toEqual({ name: recipe.id, ...recipe.server });
    }
  });

  it("every recipe names who publishes its server, and never a community package", () => {
    for (const c of CONNECTOR_CATALOG) {
      expect(["vendor", "reference", "futureagi"], c.id).toContain(c.publisher);
    }
    expect(CONNECTOR_CATALOG.filter((c) => c.publisher === "reference").map((c) => c.id)).toEqual(["filesystem", "fetch"]);
  });

  it("the withdrawn recipes are not addable, and say why", () => {
    const ids = CONNECTOR_CATALOG.map((c) => c.id);
    expect(WITHDRAWN_CONNECTORS.map((c) => c.id)).toEqual([
      "whatsapp", "telegram", "discord", "imessage", "signal", "mattermost", "teams", "gmail", "google-calendar", "google-drive", "sentry", "slack"
    ]);
    for (const withdrawn of WITHDRAWN_CONNECTORS) {
      expect(ids, withdrawn.id).not.toContain(withdrawn.id);
    }
    expect(withdrawnConnector("google-drive")?.reason).toBe("archived");
    // A vendor server in the catalog replaces the old reason: slack's archived server gave way to Slack's own,
    // whose sign-in the CLI cannot complete, so slack is withdrawn for sign-in, not as archived.
    expect(withdrawnConnector("slack")?.reason).toBe("sign-in");
    expect(ids).not.toContain("slack");
    expect(withdrawnConnector("gmail")?.reason).toBe("community");
    expect(withdrawnConnector("fetch")).toBeUndefined();
  });

  it("Sentry is withdrawn for sign-in: the emit leaves its server out, since its record signs in only self-registering clients", () => {
    expect(connectorById("sentry")).toBeUndefined();
    const withdrawn = withdrawnConnector("sentry")!;
    expect(withdrawn.reason).toBe("sign-in");
    expect(withdrawn.label).toBe("Sentry");
    expect(withdrawn.detail).toMatch(/^the shared catalog leaves its server out of the open-source list: the sign-in it records for open-source use accepts only a client that registers itself with the server \(/);
    for (const entry of WITHDRAWN_CONNECTORS) expect(entry.reason === "sign-in", entry.id).toBe(entry.detail !== undefined);
    // No reason claims what a server as a whole accepts: it speaks for the records it was built from.
    for (const entry of WITHDRAWN_CONNECTORS) expect(entry.detail ?? "", entry.id).not.toMatch(/server accepts sign-in only/);
  });

  it("Linear uses its bundle API-key recipe, while Sentry stays withdrawn with no hard-coded fallback", () => {
    expect(connectorById("linear")).toEqual({
      id: "linear",
      label: "Linear",
      category: "dev",
      summary: "issues, projects & cycles",
      auth: "api_key",
      requiresEnv: ["LINEAR_API_KEY"],
      setupNote: "a Linear API key. A key with only the Read permission gives read-only access.",
      server: { url: "https://mcp.linear.app/mcp", authTokenEnv: "LINEAR_API_KEY" },
      publisher: "vendor"
    });
    expect(withdrawnConnector("linear")).toBeUndefined();
    expect(connectorById("sentry")).toBeUndefined();
    expect(connectorById("sentry-remote")).toBeUndefined();
    expect(withdrawnConnector("sentry")).toEqual({
      id: "sentry",
      label: "Sentry",
      reason: "sign-in",
      detail:
        "the shared catalog leaves its server out of the open-source list: the sign-in it records for open-source use " +
        "accepts only a client that registers itself with the server (a client ID metadata document or dynamic client registration), " +
        "and `omega mcp login` signs in only with a client id you register with the vendor"
    });
  });

  it("every OAuth recipe claims a client you register with the vendor and pins one loopback redirect", () => {
    const oauth = CONNECTOR_CATALOG.filter((c) => c.auth === "oauth");
    expect(oauth.map((c) => c.id)).toEqual(["airtable"]);
    for (const c of oauth) {
      expect(c.setupNote, c.id).toMatch(/sign-in uses an OAuth app you register with the vendor as a public client: PKCE on, no client secret \(the CLI sends none\)/);
      expect(c.setupNote, c.id).toContain("--oauth-redirect http://127.0.0.1:47318/callback");
    }
  });

  it("ships the official Playwright browser MCP (full toolset, like Claude Code/Hermes)", () => {
    const pw = connectorById("playwright");
    expect(pw, "playwright connector present").toBeDefined();
    expect(pw!.server.args).toContain("@playwright/mcp@latest"); // canonical published server
    expect(pw!.auth).toBe("none"); // launches a local browser, no credentials
  });

  it("github connects GitHub's hosted server with a personal access token from the environment", () => {
    const github = connectorById("github")!;
    expect(github.server.url).toBe("https://api.githubcopilot.com/mcp/");
    expect(github.server.authTokenEnv).toBe("GITHUB_PERSONAL_ACCESS_TOKEN");
    expect(github.server.command).toBeUndefined();
    expect(github.auth).toBe("api_key");
    expect(github.requiresEnv).toEqual(["GITHUB_PERSONAL_ACCESS_TOKEN"]);
    const res = addConnector("github", "user", { env: { OMEGA_HOME: `/tmp/omega-connectors-gh-${process.pid}` } });
    expect(res.note).toMatch(/GITHUB_PERSONAL_ACCESS_TOKEN/);
  });

  it("no connector starts a reference server upstream archived", () => {
    const archived = /^@modelcontextprotocol\/server-(github|gitlab|slack|gdrive|postgres|brave-search)(@|$)|^mcp-server-(sqlite|sentry)$/;
    const flagged = CONNECTOR_CATALOG.filter((c) => (c.server.args ?? []).some((arg) => archived.test(arg))).map((c) => c.id);
    expect(flagged).toEqual([]);
  });

  it("entries needing credentials are marked api_key/oauth/local-setup, not 'none'", () => {
    expect(connectorById("line")!.auth).toBe("api_key");
    expect(connectorById("airtable")!.auth).toBe("oauth");
    expect(connectorById("github")!.auth).toBe("api_key");
    expect(connectorById("sms")!.auth).toBe("local-setup");
    expect(connectorById("fetch")!.auth).toBe("none");
  });
});

describe("connectorServerEntry", () => {
  it("uses the connector id as the server name", () => {
    const e = connectorServerEntry(connectorById("notion")!);
    expect(e.name).toBe("notion");
    expect(e.command).toBe("npx");
  });
});

describe("connectorCatalogWithStatus", () => {
  it("marks connected the connectors present in the configured names", () => {
    const status = connectorCatalogWithStatus(["notion", "Airtable"]);
    expect(status.find((c) => c.id === "notion")!.connected).toBe(true);
    expect(status.find((c) => c.id === "airtable")!.connected).toBe(true); // case-insensitive
    expect(status.find((c) => c.id === "stripe")!.connected).toBe(false);
  });

  it("recognizes common imported MCP server aliases as catalog connectors", () => {
    const status = connectorCatalogWithStatus(["line-bot", "github-mcp", "Browser", "web-fetch"]);

    expect(connectorIdForConfiguredName("notionhq-notion-mcp-server")).toBe("notion");
    expect(connectorByConfiguredName("twilio")?.id).toBe("sms");
    // A withdrawn recipe's server, configured as the user's own entry, is not claimed by the catalog.
    expect(connectorIdForConfiguredName("slack-mcp")).toBeUndefined();
    expect(connectorIdForConfiguredName("whatsapp")).toBeUndefined();
    expect(status.find((c) => c.id === "line")!.connected).toBe(true);
    expect(status.find((c) => c.id === "github")!.connected).toBe(true);
    expect(status.find((c) => c.id === "playwright")!.connected).toBe(true);
    expect(status.find((c) => c.id === "fetch")!.connected).toBe(true);
  });

  it("resolves imported MCP tool names from canonical and alias server prefixes", () => {
    expect(connectorIdForToolName("line_push_text_message")).toBe("line");
    expect(connectorIdForToolName("github-mcp_search_repos")).toBe("github");
    expect(connectorIdForToolName("line-bot_get_profile")).toBe("line");
    expect(connectorIdForToolName("airtable_list_bases")).toBe("airtable");
    expect(connectorIdForToolName("slack_post_message")).toBeUndefined(); // a recipe withdrawn for sign-in claims no tools
    expect(connectorIdForToolName("whatsapp_send_message")).toBeUndefined(); // a withdrawn recipe's tools stay the user's own
    expect(connectorIdForToolName("web-fetch_fetch_url")).toBe("fetch");
    expect(connectorIdForToolName("drive_task_tree")).toBeUndefined();
    expect(connectorIdForToolName("plainToolWithoutPrefix")).toBeUndefined();
  });
});

describe("addConnector (writes through the real MCP writer)", () => {
  it("adds a known connector and returns an honest follow-up note", () => {
    // Spy on the module's writer by routing through a temp file via OMEGA_HOME.
    const tmp = `/tmp/omega-connectors-test-${process.pid}`;
    const io = { env: { OMEGA_HOME: tmp } };
    const res = addConnector("airtable", "user", io);
    expect(res.ok).toBe(true);
    expect(res.id).toBe("airtable");
    // The CLI signs in with an OAuth client the user registers; the note says so instead of promising a login.
    expect(res.note).toMatch(/OAuth app you register with the vendor as a public client/);
    expect(res.note).toMatch(/--oauth-client-id <your client id> --oauth-redirect http:\/\/127\.0\.0\.1:47318\/callback/);
    expect(res.note).toMatch(/omega mcp login airtable/);
  });

  it("an OAuth recipe's command writes a login-ready config that sends the pinned redirect", async () => {
    const { mcpCommand, configuredServers } = await import("../mcp-command.js");
    for (const recipe of CONNECTOR_CATALOG.filter((c) => c.auth === "oauth")) {
      const home = mkdtempSync(path.join(tmpdir(), `omega-connectors-oauth-${recipe.id}-`));
      try {
        const io = { env: { OMEGA_HOME: home }, stdout: () => {} };
        const command = /`omega mcp (add [^`]+)`/.exec(recipe.setupNote ?? "")?.[1];
        expect(command, recipe.id).toBeDefined();
        // Every bundle value in the command is one plain word here (none needs quoting), so a space split is exact.
        expect(command, recipe.id).not.toMatch(/'/);
        const args = command!.replace("<your client id>", "CLIENT").split(" ");
        expect(await mcpCommand(args, io), recipe.id).toBe(0);
        const entry = configuredServers("user", io).find((server) => server.name === recipe.id)!;
        expect(entry.url, recipe.id).toBe(recipe.server.url);
        const resolved = resolveMcpOAuthProvider(entry);
        expect(resolved.ok, recipe.id).toBe(true);
        if (!resolved.ok) continue;
        expect(resolved.provider.clientId).toBe("CLIENT");
        expect(resolved.provider.redirectUri).toBe("http://127.0.0.1:47318/callback");
        const authorize = new URL(buildMcpAuthorizeUrl(resolved.provider, resolved.provider.redirectUri!, "challenge", "state"));
        expect(authorize.searchParams.get("redirect_uri"), recipe.id).toBe("http://127.0.0.1:47318/callback");
        expect(authorize.searchParams.get("code_challenge_method"), recipe.id).toBe("S256");
        // The scopes go out space-separated, the one form a recipe's vendor must document.
        const scopes = [...command!.matchAll(/--oauth-scope (\S+)/g)].map((match) => match[1]);
        expect(scopes.length, recipe.id).toBeGreaterThan(1);
        expect(authorize.searchParams.get("scope"), recipe.id).toBe(scopes.join(" "));
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    }
  });

  it("a recipe withdrawn for sign-in is refused with its reason, and writes nothing", async () => {
    const { configuredServers } = await import("../mcp-command.js");
    const home = mkdtempSync(path.join(tmpdir(), "omega-connectors-signin-"));
    try {
      const io = { env: { OMEGA_HOME: home } };
      const res = addConnector("sentry", "user", io);
      expect(res.ok).toBe(false);
      expect(res.note).toMatch(/^Sentry has no recipe: the shared catalog leaves its server out of the open-source list: the sign-in it records for open-source use accepts only a client that registers itself with the server \(/);
      expect(res.note).toMatch(/`omega mcp login` signs in only with a client id you register with the vendor$/);
      expect(res.note).not.toMatch(/add it as your own entry/);
      expect(configuredServers("user", io)).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("/connect linear writes its API-key recipe and explains the key it needs", async () => {
    const { configuredServers } = await import("../mcp-command.js");
    const home = mkdtempSync(path.join(tmpdir(), "omega-connectors-linear-"));
    try {
      const io = { env: { OMEGA_HOME: home } };
      const res = addConnector("linear", "user", io);
      expect(res).toEqual({
        ok: true,
        id: "linear",
        note: "set LINEAR_API_KEY before it works; a Linear API key. A key with only the Read permission gives read-only access."
      });
      expect(configuredServers("user", io)).toEqual([
        { name: "linear", url: "https://mcp.linear.app/mcp", authTokenEnv: "LINEAR_API_KEY" }
      ]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("/connect slack is refused with the reason Slack's sign-in fails, and writes nothing", async () => {
    const { configuredServers } = await import("../mcp-command.js");
    const home = mkdtempSync(path.join(tmpdir(), "omega-connectors-slack-"));
    try {
      const io = { env: { OMEGA_HOME: home } };
      const res = addConnector("slack", "user", io);
      expect(res.ok).toBe(false);
      expect(res.note).toBe("Slack has no recipe: the shared catalog's record does not prove the vendor lets a person register a client without a secret, while `omega mcp login` sends no client secret");
      expect(res.note).not.toMatch(/archived/);
      expect(configuredServers("user", io)).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("/connect sentry-remote is unknown: the emit leaves Sentry's server out, so no recipe exists and nothing is written", async () => {
    const { configuredServers } = await import("../mcp-command.js");
    const home = mkdtempSync(path.join(tmpdir(), "omega-connectors-sentry-remote-"));
    try {
      const io = { env: { OMEGA_HOME: home } };
      expect(addConnector("sentry-remote", "user", io)).toEqual({ ok: false, id: "sentry-remote", note: 'unknown connector "sentry-remote"' });
      expect(configuredServers("user", io)).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("the note carries every recipe's setup note: placeholders to replace, a path to edit, a key's requirements", () => {
    const home = mkdtempSync(path.join(tmpdir(), "omega-connectors-notes-"));
    try {
      const io = { env: { OMEGA_HOME: home } };
      // Feishu's command holds <app_id> and <app_secret> placeholders and names no variable.
      expect(addConnector("feishu", "user", io).note).toBe("replace <app_id>/<app_secret> with your Lark app credentials (open.larksuite.com)");
      expect(addConnector("filesystem", "user", io).note).toBe("edit the path arg to the directory you want exposed");
      expect(addConnector("line", "user", io).note).toBe(
        "set CHANNEL_ACCESS_TOKEN, DESTINATION_USER_ID before it works; get a channel access token from the LINE Developers console (developers.line.biz)"
      );
      expect(addConnector("notion", "user", io).note).toBe("set NOTION_TOKEN before it works");
      expect(addConnector("fetch", "user", io).note).toBeUndefined();
      for (const recipe of CONNECTOR_CATALOG) {
        const note = addConnector(recipe.id, "user", io).note;
        if (recipe.setupNote !== undefined) expect(note, recipe.id).toContain(recipe.setupNote);
        for (const name of recipe.requiresEnv ?? []) expect(note, recipe.id).toContain(name);
        if (recipe.auth !== "none") expect(note, `${recipe.id} needs something first`).toBeDefined();
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("a withdrawn connector is refused with the policy and the way to add your own entry", () => {
    const res = addConnector("whatsapp", "user", { env: { OMEGA_HOME: `/tmp/omega-connectors-wd-${process.pid}` } });
    expect(res.ok).toBe(false);
    expect(res.note).toMatch(/WhatsApp has no recipe: the catalog lists only servers that the app's vendor, the MCP project or Future AGI publishes, and the one it used was a community package/);
    expect(res.note).toMatch(/omega mcp add whatsapp <command>/);
    const archived = addConnector("google-drive", "user", { env: { OMEGA_HOME: `/tmp/omega-connectors-wd2-${process.pid}` } });
    expect(archived.note).toMatch(/archived upstream/);
  });

  it("api_key connectors note the env var to set", () => {
    const tmp = `/tmp/omega-connectors-test2-${process.pid}`;
    const res = addConnector("notion", "user", { env: { OMEGA_HOME: tmp } });
    expect(res.ok).toBe(true);
    expect(res.note).toMatch(/NOTION_TOKEN/);
  });

  it("rejects an unknown connector without writing", () => {
    const res = addConnector("myspace", "user", { env: { OMEGA_HOME: `/tmp/omega-x-${process.pid}` } });
    expect(res.ok).toBe(false);
    expect(res.note).toMatch(/unknown/);
  });

  it("`omega mcp add` with a recipe's command writes exactly the recipe's entry (docs: connector-catalog.md)", async () => {
    const { mcpCommand, configuredServers } = await import("../mcp-command.js");
    const io = { env: { OMEGA_HOME: `/tmp/omega-connectors-cli-${process.pid}-${Math.floor(performance.now())}` }, stdout: () => {} };
    expect(await mcpCommand(["add", "fetch", "uvx", "mcp-server-fetch"], io)).toBe(0);
    expect(await mcpCommand(["add", "airtable", "--url", "https://mcp.airtable.com/mcp"], io)).toBe(0);
    const written = configuredServers("user", io);
    expect(written.find((entry) => entry.name === "fetch")).toEqual(connectorServerEntry(connectorById("fetch")!));
    expect(written.find((entry) => entry.name === "airtable")).toEqual(connectorServerEntry(connectorById("airtable")!));
  });

  it("a freshly added connector then shows connected in listConnectors", async () => {
    const { listConnectors } = await import("./connectors.js");
    const tmp = `/tmp/omega-connectors-list-${process.pid}-${Math.floor(performance.now())}`;
    const io = { env: { OMEGA_HOME: tmp } };
    addConnector("filesystem", "user", io);
    const after = listConnectors("user", io);
    expect(after.find((c) => c.id === "filesystem")!.connected).toBe(true);
  });
});
