/**
 * /connect recipes: the kept recipes reuse the catalog's servers, the community-package policy
 * (no community packages) withdraws the rest, and a new bundle server becomes a recipe derived from its records, or is
 * skipped with its reason when a recipe could not describe it honestly. A recipe that signs in
 * reads every record the bundle has for its server's URL (server-records.mjs), not only the one
 * the OSS subset emits; an OAuth recipe states a sign-in only when such a record says
 * `omega mcp login` can complete it and its vendor documents what the CLI sends (vendor-oauth.mjs).
 * Crafted bundles for that rule: server-records.test.mjs. Recipes follow the catalog: a server the
 * catalog does not list (left out by the emit, denied, or refused by the sign-in gate) gets no
 * recipe, whatever its other records say, and a kept recipe `from` one is withdrawn with the
 * catalog's reason.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { NO_RECORD, buildCatalog } from "./catalog.mjs";
import { readDeny } from "./connectable.mjs";
import { readOverlay } from "./generate.mjs";
import { HERE, readSlot } from "./inputs.mjs";
import { apiKeyEnvName, buildRecipes, categoryFor } from "./recipes.mjs";
import { chooseSignIn, recordUse, serverRecords } from "./server-records.mjs";
import { OAUTH_REDIRECT_URI, oauthSignIn, shellWord } from "./sign-in.mjs";
import { readVendorOAuth } from "./vendor-oauth.mjs";

const LEGACY = JSON.parse(readFileSync(path.join(HERE, "testdata", "legacy-2afe4a0cc.json"), "utf8"));
const clone = (value) => JSON.parse(JSON.stringify(value));

function goldenOverlay() {
  // The overlay as it matched bundle 2026.10.20.0.
  const overlay = structuredClone(readOverlay());
  overlay.recipeExclusions = overlay.recipeExclusions.filter((entry) => entry.id !== "notion");
  for (const id of ["github-remote", "linear", "notion"]) overlay.servers.find((server) => server.id === id).auth = "oauth";
  return overlay;
}

/** The catalog of a slot as generate() builds it: the deny list applies to the current slot. */
const catalogFor = (slotName, overlay = slotName === "golden" ? goldenOverlay() : readOverlay()) => {
  const slot = typeof slotName === "string" ? readSlot(slotName) : slotName;
  return buildCatalog(slot, overlay, { deny: slotName === "current" ? readDeny() : [] });
};
const recipesFor = (slotName, overlay = slotName === "golden" ? goldenOverlay() : readOverlay()) => buildRecipes(catalogFor(slotName, overlay), overlay);

const KEPT = ["feishu", "line", "sms", "dingtalk", "notion", "linear", "github", "sentry", "filesystem", "fetch", "playwright"];
/** Kept recipes whose server the emit of bundle 2026.11.16.2 leaves out (self-registration only): withdrawn for sign-in. */
const SIGN_IN_WITHDRAWN = ["sentry"];
const KEPT_CURRENT = KEPT.filter((id) => !SIGN_IN_WITHDRAWN.includes(id));
/** Inline overlay recipes added after the shared catalog: hosted vendor servers the bundle does not carry. */
const INLINE_ADDED = ["aimlapi"];
/** Recipes derived from bundle 2026.11.16.2's records, in emit order. */
const FROM_BUNDLE = [
  "airtable", "apify", "assemblyai", "atlassian", "aws", "bannerbear", "baseten", "better-stack", "bland-ai", "brevo", "brex",
  "bright-data", "browserless", "buffer", "buildkite", "checkly", "circleci", "cloudflare", "cockroachdb-cloud", "context7-remote",
  "crisp", "cronitor", "diffbot", "digitalocean", "easypost", "firecrawl", "fireflies-api-key", "fivetran", "google-analytics-local",
  "hcp-terraform", "honeycomb", "hugging-face", "incident-io", "jam-dev", "jina-ai", "kagi", "klaviyo", "linkup", "mailchimp",
  "medusa", "meta-ads", "microsoft-azure", "mistral-ai", "monday-com", "motherduck", "neon", "northflank", "orb", "oxylabs", "paddle",
  "parallel-search", "parallel-task", "paypal", "perplexity", "planetscale", "posthog", "pulumi", "render", "resend", "retell-ai", "rootly",
  "sanity", "scraperapi", "semgrep", "serpapi", "spider-cloud", "square-local", "storyblok", "stripe", "superhuman-docs", "teamwork-com", "telnyx",
  "ticktick", "tinybird", "todoist-local", "typefully", "upstash", "uptimerobot", "vapi", "weights-and-biases", "wrike", "x-twitter",
  "xata", "you-com", "zapier"
];
const WITHDRAWN = ["whatsapp", "telegram", "discord", "imessage", "signal", "mattermost", "teams", "gmail", "google-calendar", "google-drive"];
/** Publisher-policy withdrawals whose app's vendor server the bundle now carries, with no record the CLI can sign in with. */
const VENDOR_WITHDRAWN = ["slack"];
const ENDPOINTS = readVendorOAuth(readOverlay());
/** The catalog's reason for a server the emit leaves out (connectable.mjs leftOutDetail), as `/connect` shows it. */
const LEFT_OUT =
  "the shared catalog leaves its server out of the open-source list: the sign-in it records for open-source use " +
  "accepts only a client that registers itself with the server (a client ID metadata document or dynamic client registration), " +
  "and `omega mcp login` signs in only with a client id you register with the vendor";

/** The bundle's records for the server a recipe (derived, or an overlay recipe `from` it) signs in to. */
function recordsFor(slotName, id) {
  const overlay = slotName === "golden" ? goldenOverlay() : readOverlay();
  const catalog = catalogFor(slotName, overlay);
  const serverId = overlay.recipes.find((recipe) => recipe.id === id)?.from ?? id;
  const row = catalog.joined.find((entry) => entry.server.id === serverId);
  return row === undefined ? [] : serverRecords(catalog.bundle, row);
}

test("current bundle 2026.11.16.2: 10 kept recipes in their old order, then the bundle's; 10 withdrawn by the publisher policy and 2 for sign-in; nothing lost", () => {
  const { recipes, withdrawn, skipped } = recipesFor("current");
  assert.deepEqual(recipes.map((recipe) => recipe.id), [...KEPT_CURRENT, ...INLINE_ADDED, ...FROM_BUNDLE]);
  assert.deepEqual(withdrawn.map((entry) => entry.id), [...WITHDRAWN, ...SIGN_IN_WITHDRAWN, ...VENDOR_WITHDRAWN]);
  assert.deepEqual(skipped.map((entry) => entry.id), ["github", "notion"]);
  for (const entry of skipped) assert.match(entry.reason, /recipe uses/);
  const legacyIds = LEGACY.connectorCatalog.map((recipe) => recipe.id);
  assert.deepEqual(FROM_BUNDLE.filter((id) => legacyIds.includes(id)), [], "no bundle recipe brings an old one back");
  assert.deepEqual([...KEPT_CURRENT, ...WITHDRAWN, ...SIGN_IN_WITHDRAWN, ...VENDOR_WITHDRAWN].sort(), [...legacyIds].sort(), "every old recipe is kept or withdrawn with a reason");
});

test("current bundle 2026.11.16.2: the inline aimlapi recipe is AI/ML API's hosted server with a bearer key, publisher source dropped", () => {
  assert.deepEqual(recipesFor("current").recipes.find((recipe) => recipe.id === "aimlapi"), {
    id: "aimlapi",
    label: "AI/ML API",
    category: "search",
    summary: "web search, crawling, document parsing, social and SEO data, plus chat, image, video, speech and embedding models (AI/ML API's hosted server)",
    auth: "api_key",
    requiresEnv: ["AIMLAPI_API_KEY"],
    setupNote: "an AI/ML API key (aimlapi.com/app/keys), sent as a bearer token. Model lookups and account checks are free; generation, chat, embeddings and tool runs are billed pay-as-you-go to your AI/ML API account.",
    server: { url: "https://mcp.aimlapi.com/mcp", authTokenEnv: "AIMLAPI_API_KEY" },
    publisher: "vendor"
  });
  assert.equal(catalogFor("current").entries.some((entry) => entry.id === "aimlapi"), false, "a recipe only: MCP_SERVER_CATALOG lists what the bundle carries");
});

test("current bundle 2026.11.16.2: the github /connect recipe is pinned exactly", () => {
  assert.deepEqual(recipesFor("current").recipes.find((recipe) => recipe.id === "github"), {
    id: "github",
    label: "GitHub",
    category: "dev",
    summary: "repos, issues & pull requests (GitHub's hosted server)",
    auth: "api_key",
    requiresEnv: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
    setupNote: "a GitHub personal access token. The server can use many GitHub APIs, so grant only the permissions the agent needs.",
    server: { url: "https://api.githubcopilot.com/mcp/", authTokenEnv: "GITHUB_PERSONAL_ACCESS_TOKEN" },
    publisher: "vendor"
  });
});

test("current bundle 2026.11.16.2: the four vendor-local recipes pin stdio commands and the user's own environment placeholders", () => {
  const catalog = catalogFor("current");
  const { recipes } = buildRecipes(catalog, readOverlay());
  // Stdio recipes expose the record's environment names as api_key inputs, not hosted OAuth.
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
    assert.deepEqual(recipes.find((entry) => entry.id === recipe.id), recipe, recipe.id);
    const row = catalog.joined.find((entry) => entry.server.id === recipe.id);
    assert.equal(row.provider.app, recipe.id === "square-local" ? "square" : recipe.id, recipe.id);
    assert.equal(row.provider.id, "local", recipe.id);
    assert.equal(row.provider.kind, "vendor_local", recipe.id);
    assert.equal(row.provider.publisher, "vendor", recipe.id);
    assert.deepEqual(row.provider.auth, { kind: "local_setup" }, recipe.id);
    assert.deepEqual(Object.keys(row.provider.transport.env).sort(), recipe.requiresEnv, recipe.id);
    assert.equal(row.server.transport, "stdio", recipe.id);
    assert.equal(row.server.hosted, false, recipe.id);
    assert.equal(row.server.trusted, false, recipe.id);
    assert.equal(row.server.url, undefined, recipe.id);
    assert.equal(row.server.auth, undefined, recipe.id);
  }
});

test("current bundle: Sentry is withdrawn for sign-in with the emit's rule, and its record is the only one at its server", () => {
  const { withdrawn } = recipesFor("current");
  assert.deepEqual(withdrawn.find((entry) => entry.id === "sentry"), { id: "sentry", label: "Sentry", reason: "sign-in", detail: LEFT_OUT });
  // The bundle records one way into Sentry's server, so nothing else could give the CLI a way in.
  const catalog = catalogFor("current");
  const atUrl = catalog.bundle.providers.filter((provider) => provider.transport?.url === "https://mcp.sentry.dev/mcp");
  assert.deepEqual(atUrl.map((provider) => `${provider.app}/${provider.id}`), ["sentry/mcp"]);
  assert.deepEqual(recordsFor("current", "sentry"), [], "the catalog does not list sentry-remote, so no recipe reads its records");
});

test("crafted bundle: a server the emit leaves out gets no recipe, even with a bearer-key record at its URL (no fallback)", () => {
  // The current slot lists these token servers. Restore the self-registration-only premise
  // in a cloned slot, retaining their usable key records as non-emitted siblings.
  const slot = clone(readSlot("current"));
  for (const [appId, oauthId, keyId] of [["linear", "mcp", "api-key"], ["atlassian", "rovo-mcp", "service-account-key"]]) {
    slot.catalog.apps.find((app) => app.id === appId).defaultProvider = oauthId;
    const oauth = slot.catalog.providers.find((provider) => provider.app === appId && provider.id === oauthId);
    oauth["x-omega"] = { ...oauth["x-omega"], ossId: appId };
    delete oauth["x-omega"].oss;
    const key = slot.catalog.providers.find((provider) => provider.app === appId && provider.id === keyId);
    key["x-omega"] = { ...key["x-omega"], oss: "exclude" };
  }
  slot.registry.servers = slot.registry.servers.filter((server) => !["linear", "atlassian"].includes(server.id));
  const catalog = catalogFor(slot);
  const { recipes, withdrawn } = buildRecipes(catalog, readOverlay());
  // Linear and Atlassian still record a key their server takes, but this emit leaves both out.
  for (const [url, key] of [["https://mcp.linear.app/mcp", "linear/api-key"], ["https://mcp.atlassian.com/v2/mcp?tools=all", "atlassian/service-account-key"]]) {
    const atUrl = catalog.bundle.providers.filter((provider) => provider.transport?.url === url).map((provider) => `${provider.app}/${provider.id}`);
    assert.ok(atUrl.includes(key), `${key} is recorded at ${url}`);
    assert.equal(recipes.find((recipe) => recipe.server.url === url), undefined, `no recipe reaches ${url}`);
  }
  assert.equal(recipes.find((recipe) => recipe.id === "atlassian"), undefined);
  assert.deepEqual(withdrawn.find((entry) => entry.id === "linear"), { id: "linear", label: "Linear", reason: "sign-in", detail: LEFT_OUT });
  // No recipe reaches a hosted server the emit leaves out: Notion's recipe is Notion's own local server.
  const hosts = recipes.filter((recipe) => recipe.server.url !== undefined).map((recipe) => new URL(recipe.server.url).host);
  for (const host of ["mcp.linear.app", "mcp.notion.com", "mcp.sentry.dev", "mcp.atlassian.com"]) assert.ok(!hosts.includes(host), host);
  const notion = recipes.find((recipe) => recipe.id === "notion");
  assert.deepEqual(notion.server, { command: "npx", args: ["-y", "@notionhq/notion-mcp-server"], env: { NOTION_TOKEN: "" } });
});

test("an overlay recipe keeps the kind of sign-in it prefers when its server's records allow both", () => {
  const kinds = (id, endpoints) => recordsFor("current", id).map((provider) => recordUse(id, "u", provider, endpoints).kind).filter(Boolean).sort();
  assert.deepEqual(kinds("github", ENDPOINTS), ["bearer"], "GitHub documents nothing overlay.json records about what the CLI sends");
  // Crafted statements for GitHub's OAuth app make both kinds usable: the key recipe keeps the key.
  const github = { authorizeUrl: "https://github.com/login/oauth/authorize", checked: "2026-10-21" };
  for (const name of ["scopeSeparator", "loopbackRedirect", "publicClient"]) {
    github[name] = { value: name === "scopeSeparator" ? " " : true, source: "https://github.example/crafted", quote: "crafted for this test" };
  }
  const crafted = clone(readOverlay());
  crafted.oauthEndpoints.push(github);
  assert.deepEqual(kinds("github", readVendorOAuth(crafted)), ["bearer", "oauth"]);
  const current = recipesFor("current", crafted).recipes.find((recipe) => recipe.id === "github");
  assert.deepEqual(current.server, { url: "https://api.githubcopilot.com/mcp/", authTokenEnv: "GITHUB_PERSONAL_ACCESS_TOKEN" });
  // The golden bundle records only GitHub's OAuth app for its hosted server, so the key recipe signs in with that instead.
  const craftedGolden = goldenOverlay();
  craftedGolden.oauthEndpoints.push(github);
  const golden = recipesFor("golden", craftedGolden).recipes.find((recipe) => recipe.id === "github");
  assert.equal(golden.auth, "oauth");
  assert.equal(golden.requiresEnv, undefined);
  assert.match(golden.setupNote, /--oauth-authorize https:\/\/github\.com\/login\/oauth\/authorize /);
  // Without them, the golden github recipe is withdrawn: nothing says GitHub accepts what the CLI sends.
  assert.match(recipesFor("golden").withdrawn.find((entry) => entry.id === "github").detail, /^Omega has no statement from its vendor that its OAuth sign-in accepts what `omega mcp login` sends: /);
});

test("an http recipe that signs in takes requiresEnv from its key, never from overlay.json", () => {
  const overlay = clone(readOverlay());
  overlay.recipes.find((recipe) => recipe.id === "github").requiresEnv = ["GITHUB_TOKEN"];
  assert.throws(() => recipesFor("current", overlay), /recipe github: an http recipe that signs in names its key in authTokenEnv, and requiresEnv is derived from it/);
});

test("a recipe from an http server only overlay.json lists is withdrawn: nothing records its sign-in, so the hard-coded entry is never offered", () => {
  const overlay = clone(readOverlay());
  overlay.servers.push({
    id: "acme-hosted",
    name: "Acme (hosted)",
    description: "Acme's hosted MCP server.",
    transport: "http",
    url: "https://mcp.acme.example/mcp",
    trusted: false,
    auth: "api_key",
    hosted: true,
    tags: ["developer"],
    publisher: "vendor",
    publisherSource: "https://acme.example/docs/mcp"
  });
  const recipe = { from: "acme-hosted", category: "dev", summary: "Acme projects." };
  overlay.recipes.push({ ...recipe, id: "acme", label: "Acme", auth: "api_key", authTokenEnv: "ACME_TOKEN" });
  overlay.recipes.push({ ...recipe, id: "acme-oauth", label: "Acme (OAuth)", auth: "oauth" });
  const catalog = catalogFor("current", overlay);
  assert.equal(catalog.entries.find((entry) => entry.id === "acme-hosted"), undefined);
  assert.deepEqual(catalog.absent.find((entry) => entry.id === "acme-hosted"), { id: "acme-hosted", why: "sign-in", detail: NO_RECORD });
  const { recipes, withdrawn } = buildRecipes(catalog, overlay);
  for (const id of ["acme", "acme-oauth"]) {
    assert.equal(recipes.find((entry) => entry.id === id), undefined, id);
    assert.deepEqual(withdrawn.find((entry) => entry.id === id)?.detail, NO_RECORD, id);
  }
});

test("kept recipes preserve their behavior except Linear's pinned token relisting; the ones whose server left are withdrawn, not moved", () => {
  const { recipes, withdrawn } = recipesFor("current");
  for (const id of SIGN_IN_WITHDRAWN) {
    assert.equal(recipes.find((entry) => entry.id === id), undefined, id);
    assert.equal(withdrawn.find((entry) => entry.id === id)?.reason, "sign-in", id);
  }
  for (const recipe of recipes.filter((entry) => KEPT.includes(entry.id))) {
    const legacy = LEGACY.connectorCatalog.find((old) => old.id === recipe.id);
    // Linear was relisted on its token endpoint in 2026.11.16.1; keep all other legacy locks.
    const expected = recipe.id === "linear"
      ? { ...legacy, auth: "api_key", requiresEnv: ["LINEAR_API_KEY"], server: { url: "https://mcp.linear.app/mcp", authTokenEnv: "LINEAR_API_KEY" } }
      : legacy;
    for (const field of ["label", "category", "summary", "auth", "requiresEnv", "server"]) {
      assert.deepEqual(recipe[field], expected[field], `${recipe.id}.${field}`);
    }
  }
});

test("a recipe for a catalog server reuses that server's command or URL", () => {
  const overlay = goldenOverlay();
  const catalog = buildCatalog(readSlot("golden"), overlay);
  const { recipes, withdrawn } = buildRecipes(catalog, overlay);
  for (const spec of overlay.recipes.filter((recipe) => recipe.from)) {
    const server = catalog.entries.find((entry) => entry.id === spec.from);
    const recipe = recipes.find((entry) => entry.id === spec.id);
    if (recipe === undefined) {
      assert.equal(withdrawn.find((entry) => entry.id === spec.id)?.reason, "sign-in", `${spec.id}: only a sign-in withdrawal drops a kept recipe`);
      continue;
    }
    if (server.transport === "http") assert.equal(recipe.server.url, server.url, spec.id);
    else assert.deepEqual(recipe.server.args.slice(0, server.args.length), [...server.args], spec.id);
  }
});

test("every recipe names an allowed publisher; no withdrawn package comes back from the overlay", () => {
  for (const slot of ["current", "golden"]) {
    const { recipes } = recipesFor(slot);
    for (const recipe of recipes) assert.ok(["vendor", "reference", "futureagi"].includes(recipe.publisher), `${slot}:${recipe.id}`);
  }
  const ids = readOverlay().recipes.map((recipe) => recipe.id);
  for (const id of WITHDRAWN) assert.ok(!ids.includes(id), `${id} is withdrawn but still an overlay recipe`);
  const packages = JSON.stringify(readOverlay().recipes);
  for (const name of ["@modelcontextprotocol/server-slack", "@modelcontextprotocol/server-gdrive"]) assert.ok(!packages.includes(name), name);
});

test("an inline recipe without a publisher source, or with a community publisher, is refused", () => {
  const overlay = clone(readOverlay());
  delete overlay.recipes[0].publisherSource;
  assert.throws(() => recipesFor("current", overlay), /recipe feishu: an inline server needs an https publisherSource/);
  const community = clone(readOverlay());
  community.recipes[1].publisher = "community";
  assert.throws(() => recipesFor("current", community), /recipe line: publisher community is not allowed/);
});

test("golden bundle: new servers become recipes derived from their records", () => {
  const { recipes, skipped, withdrawn } = recipesFor("golden");
  assert.deepEqual(recipes.map((recipe) => recipe.id), [...KEPT.filter((id) => !["linear", "github", "sentry"].includes(id)), ...INLINE_ADDED, "close", "stripe"]);
  const stripe = recipes.find((recipe) => recipe.id === "stripe");
  assert.deepEqual(stripe, {
    id: "stripe",
    label: "Stripe",
    category: "productivity",
    summary: "Payments, customers and invoices.",
    auth: "api_key",
    requiresEnv: ["STRIPE_API_KEY"],
    server: { url: "https://mcp.stripe.com", authTokenEnv: "STRIPE_API_KEY" },
    publisher: "vendor"
  });
  // The golden Slack record has pkce: false, so its sign-in needs a client secret the CLI never sends.
  assert.deepEqual(withdrawn.find((entry) => entry.id === "slack"), {
    id: "slack",
    label: "Slack",
    reason: "sign-in",
    detail: "its sign-in does not use PKCE, so it needs a client secret, and `omega mcp login` sends none"
  });
  assert.deepEqual(withdrawn.map((entry) => entry.id), [...WITHDRAWN, "linear", "github", "sentry", "slack"]);
  assert.deepEqual(skipped.map((entry) => entry.id), ["github"]);
  // Close has one secret key and a prompted, non-secret scope header.
  assert.deepEqual(recipes.find((recipe) => recipe.id === "close"), {
    id: "close",
    label: "Close",
    category: "productivity",
    summary: "Sales CRM: leads, contacts and opportunities.",
    auth: "api_key",
    requiresEnv: ["CLOSE_API_KEY"],
    settingsHeaders: [{ name: "Close-Scope", label: "Scope", help: "The scope your Close admin granted the key." }],
    server: { url: "https://mcp.close.com/mcp", authTokenEnv: "CLOSE_API_KEY", authHeader: "Close-API-Key" },
    publisher: "vendor"
  });
  assert.equal(catalogFor("golden").absent.find((entry) => entry.id === "close"), undefined);
  // The golden bundle has no record of Sentry's server: the overlay's hard-coded entry is not listed in its place.
  assert.deepEqual(withdrawn.find((entry) => entry.id === "sentry"), { id: "sentry", label: "Sentry", reason: "sign-in", detail: NO_RECORD });
});

test("an OAuth recipe claims a client you register with the vendor only when a record of its server accepts one, uses PKCE, and pins the redirect", () => {
  let checked = 0;
  for (const slotName of ["current", "golden"]) {
    for (const recipe of recipesFor(slotName).recipes.filter((entry) => entry.auth === "oauth")) {
      const used = recordsFor(slotName, recipe.id).find((provider) => oauthSignIn(recipe.id, recipe.server.url, provider.auth, ENDPOINTS).setupNote === recipe.setupNote);
      const oauth2 = used?.auth.oauth2;
      assert.ok(oauth2?.registration?.includes("preregistered"), `${slotName}/${recipe.id}: the record it signs in with accepts a pre-registered client`);
      assert.equal(oauth2.pkce, true, `${slotName}/${recipe.id}: that record uses PKCE`);
      // Its vendor documents each thing the CLI sends, with a source and its words.
      const stated = ENDPOINTS.get(oauth2.authorizeUrl);
      assert.ok(stated, `${slotName}/${recipe.id}: overlay.json has its vendor's statements`);
      const needed = oauth2.scopes.length > 1 ? { scopeSeparator: " ", loopbackRedirect: true, publicClient: true } : { loopbackRedirect: true, publicClient: true };
      for (const [name, value] of Object.entries(needed)) {
        assert.equal(stated[name]?.value, value, `${slotName}/${recipe.id}: ${name}`);
        assert.match(stated[name].source, /^https:\/\//, `${slotName}/${recipe.id}: ${name} source`);
        assert.ok(stated[name].quote.length > 0, `${slotName}/${recipe.id}: ${name} quote`);
      }
      assert.ok(recipe.setupNote.includes(`--oauth-redirect ${OAUTH_REDIRECT_URI}`), `${slotName}/${recipe.id}: the command pins the redirect`);
      assert.ok(recipe.setupNote.includes(`redirect URL \`${OAUTH_REDIRECT_URI}\`.`), `${slotName}/${recipe.id}: the note names the redirect to register`);
      assert.match(recipe.setupNote, /as a public client: PKCE on, no client secret \(the CLI sends none\)/, `${slotName}/${recipe.id}`);
      checked += 1;
    }
  }
  assert.equal(checked, 1, "current airtable");
});

test("every listed bundle server that signs in has a recipe on its URL; a server the catalog refuses has none, with the reason every record gives", () => {
  let withRecipe = 0;
  let refused = 0;
  let denied = 0;
  for (const slotName of ["current", "golden"]) {
    const overlay = slotName === "golden" ? goldenOverlay() : readOverlay();
    const catalog = catalogFor(slotName, overlay);
    const absent = new Map(catalog.absent.map((entry) => [entry.id, entry]));
    const { recipes } = buildRecipes(catalog, overlay);
    const excluded = (overlay.recipeExclusions ?? []).map((entry) => entry.id);
    for (const row of catalog.joined.filter((entry) => entry.server.transport === "http" && entry.server.auth !== "none" && !excluded.includes(entry.server.id))) {
      const recipeId = overlay.recipes.find((recipe) => recipe.from === row.server.id)?.id ?? row.server.id;
      const records = serverRecords(catalog.bundle, row);
      const uses = records.map((provider) => recordUse(recipeId, row.server.url, provider, ENDPOINTS));
      const recipe = recipes.find((entry) => entry.id === recipeId);
      const why = absent.get(row.server.id);
      if (why === undefined) {
        assert.ok(uses.some((use) => use.kind !== undefined), `${slotName}/${recipeId}: a listed server has a usable record`);
        assert.equal(recipe?.server.url, row.server.url, `${slotName}/${recipeId}: a usable record gives a recipe on the same server`);
        withRecipe += 1;
        continue;
      }
      assert.equal(recipe, undefined, `${slotName}/${recipeId}: the catalog does not list it, so no recipe`);
      if (why.why === "deny") {
        denied += 1;
        continue;
      }
      assert.equal(why.detail, chooseSignIn(recipeId, row.server.url, records, undefined, ENDPOINTS).reason, `${slotName}/${recipeId}`);
      for (const use of uses) assert.ok(why.detail.includes(use.reason), `${slotName}/${recipeId}: the reason covers ${use.reason}`);
      refused += 1;
    }
  }
  assert.equal(withRecipe, 82, "current: 80 HTTP servers after the notion recipe exclusion; golden close and stripe");
  assert.equal(refused, 3, "golden github-remote, linear and slack; current refusals are left out by the emit");
  assert.equal(denied, 0, "the current deny list is empty; crafted deny coverage below");
});

test("crafted deny entries suppress both kept and derived recipes despite usable bearer records", () => {
  const overlay = readOverlay();
  const slot = readSlot("current");
  const baseline = buildRecipes(buildCatalog(slot, overlay), overlay);
  const deny = ["github-remote", "neon"].map((id) => ({
    id,
    rule: "crafted_recipe_deny",
    reason: `crafted deny for ${id}`,
    source: "https://example.com/crafted-recipe-deny",
    checked: "2026-11-16"
  }));
  const catalog = buildCatalog(slot, overlay, { deny });
  const { recipes, withdrawn } = buildRecipes(catalog, overlay);
  for (const entry of deny) {
    const recipeId = entry.id === "github-remote" ? "github" : entry.id;
    const before = baseline.recipes.find((recipe) => recipe.id === recipeId);
    assert.equal(before.auth, "api_key", `${recipeId}: usable without the deny entry`);
    assert.equal(catalog.absent.find((absent) => absent.id === entry.id)?.why, "deny", entry.id);
    assert.equal(recipes.find((recipe) => recipe.server.url === before.server.url), undefined, entry.id);
  }
  assert.deepEqual(withdrawn.find((entry) => entry.id === "github"), {
    id: "github", label: "GitHub", reason: "sign-in", detail: "crafted deny for github-remote"
  });
});

test("the overlay cannot hand-write an OAuth setup note or an OAuth recipe the bundle does not describe", () => {
  const noted = clone(readOverlay());
  Object.assign(noted.recipes.find((recipe) => recipe.id === "linear"), { auth: "oauth", setupNote: "register an app and log in" });
  assert.throws(() => recipesFor("current", noted), /recipe linear: an OAuth recipe's setup note is derived from the bundle's OAuth record; remove setupNote/);
  const inline = clone(readOverlay());
  inline.recipes.push({ id: "acme", label: "Acme", category: "dev", summary: "s", auth: "oauth", server: { url: "https://mcp.acme.example/mcp" }, publisher: "vendor", publisherSource: "https://acme.example/mcp" });
  assert.throws(() => recipesFor("current", inline), /recipe acme: an OAuth recipe needs "from" a catalog server/);
});

test("a bundle server whose id collides with a recipe must be decided in the overlay", () => {
  const slot = clone(readSlot("golden"));
  const close = slot.registry.servers.find((server) => server.id === "close");
  slot.catalog.providers.find((provider) => provider.id === "close-mcp")["x-omega"] = { ossId: "feishu" };
  close.id = "feishu";
  slot.catalog.providers.find((provider) => provider.id === "close-mcp").auth = { kind: "none" };
  close.auth = "none";
  assert.throws(() => recipesFor(slot, goldenOverlay()), /recipe id feishu is used twice: map the bundle server with "from" or add it to recipeExclusions/);
});

test("categories and key names are derived deterministically", () => {
  assert.equal(categoryFor(["communication", "email"]), "productivity");
  assert.equal(categoryFor(["messaging"]), "messaging");
  assert.equal(categoryFor(["developer", "issue-tracking"]), "dev");
  assert.equal(categoryFor(["crm"]), "productivity");
  assert.equal(categoryFor(["filesystem", "local"]), "files");
  assert.equal(categoryFor([]), "productivity");
  assert.equal(apiKeyEnvName("brave-search"), "BRAVE_SEARCH_API_KEY");
});

test("an OAuth setup command quotes every bundle value that a shell would expand or split", () => {
  assert.equal(shellWord("https://mcp.linear.app/mcp"), "https://mcp.linear.app/mcp");
  assert.equal(shellWord("data.records:read"), "data.records:read");
  assert.equal(shellWord("https://mcp.atlassian.com/v2/mcp?tools=all"), "'https://mcp.atlassian.com/v2/mcp?tools=all'");
  assert.equal(shellWord("a&b;c"), "'a&b;c'");
  assert.equal(shellWord("it's"), "'it'\\''s'");
  const fact = (value) => ({ value, source: "https://h.example/docs", quote: "crafted for this test" });
  const hx = readVendorOAuth({
    oauthEndpoints: [{ authorizeUrl: "https://h.example/auth?x=1&y=2", checked: "2026-10-21", scopeSeparator: fact(" "), loopbackRedirect: fact(true), publicClient: fact(true) }]
  });
  const { setupNote: note } = oauthSignIn(
    "hx",
    "https://h.example/mcp?tools=all",
    { oauth2: { authorizeUrl: "https://h.example/auth?x=1&y=2", tokenUrl: "https://h.example/token", scopes: ["read:x", "write x"], registration: ["preregistered"], pkce: true } },
    hx
  );
  assert.match(note, /--url 'https:\/\/h\.example\/mcp\?tools=all' --oauth-authorize 'https:\/\/h\.example\/auth\?x=1&y=2' --oauth-token https:\/\/h\.example\/token /);
  assert.match(note, /--oauth-scope read:x --oauth-scope 'write x'`, then run `omega mcp login hx`$/);
});

const ZSH = ["/bin/zsh", "/usr/bin/zsh"].find((file) => existsSync(file));

test("every generated setup command parses in zsh (the macOS default shell) to the recipe's own values", { skip: ZSH === undefined ? "no zsh on this host" : false }, () => {
  let checked = 0;
  for (const slotName of ["current", "golden"]) {
    for (const recipe of recipesFor(slotName).recipes.filter((entry) => entry.auth === "oauth" && entry.server.url !== undefined)) {
      const command = /`(omega mcp add [^`]+)`/.exec(recipe.setupNote)?.[1];
      assert.ok(command, `${slotName}/${recipe.id}: the note names an omega mcp add command`);
      // The placeholder is the user's to replace; `<` would otherwise be a redirection.
      const filled = command.replace("<your client id>", "CLIENT");
      assert.doesNotMatch(filled, /[<>]/, `${slotName}/${recipe.id}: no other placeholder`);
      const dir = mkdtempSync(path.join(tmpdir(), "om6-zsh-"));
      try {
        // -f skips every rc file; NOMATCH is on, so an unquoted glob that matches nothing aborts.
        const words = execFileSync(ZSH, ["-f", "-c", `print -rl -- ${filled}`], { cwd: dir, encoding: "utf8" }).trimEnd().split("\n");
        const scopes = words.filter((word) => word === "--oauth-scope").length;
        assert.deepEqual(words.slice(0, 5), ["omega", "mcp", "add", recipe.id, "--url"], `${slotName}/${recipe.id}`);
        assert.equal(words[5], recipe.server.url, `${slotName}/${recipe.id}: the URL is one word, unexpanded`);
        assert.deepEqual(
          [words[6], words[8], words[10], words[11], words[12], words[13]],
          ["--oauth-authorize", "--oauth-token", "--oauth-client-id", "CLIENT", "--oauth-redirect", OAUTH_REDIRECT_URI],
          `${slotName}/${recipe.id}`
        );
        assert.equal(words.length, 14 + 2 * scopes, `${slotName}/${recipe.id}: no value split into two words`);
        checked += 1;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  assert.equal(checked, 1, "current airtable");
});
