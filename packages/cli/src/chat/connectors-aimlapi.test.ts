import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configuredServers } from "../mcp-command.js";
import { addConnector, connectorById } from "./connectors.js";
import { createChatMcpClient } from "./mcp-bridge.js";

const AIMLAPI_MCP_URL = "https://mcp.aimlapi.com/mcp";
const SYNTHETIC_KEY = "synthetic-aimlapi-key-only-in-environment";

let home: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "omega-connector-aimlapi-"));
  env = { HOME: home, OMEGA_HOME: home };
  vi.stubEnv("OMEGA_HOME", home);
  vi.stubEnv("HOME", home);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("unexpected request");
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

/** Every request the MCP client makes: its URL, the bearer it carried and how it treats redirects. */
interface SentRequest {
  readonly url: string;
  readonly authorization: string | null;
  readonly redirect: RequestRedirect | undefined;
}

function recordingFetch(
  sent: SentRequest[],
  answer: (url: URL, body: { id?: number; method?: string }) => Response,
) {
  return vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    sent.push({
      url: url.href,
      authorization: headers.get("authorization"),
      redirect: init?.redirect,
    });
    const body =
      init?.body === undefined || init.body === null ? {} : JSON.parse(String(init.body));
    return answer(url, body);
  });
}

function addedEntry() {
  expect(addConnector("aimlapi", "user", { env }).ok).toBe(true);
  const [entry] = configuredServers("user", { env });
  return entry!;
}

describe("aimlapi connector recipe", () => {
  it("connects AI/ML API's hosted MCP server with a bearer key read from AIMLAPI_API_KEY", () => {
    const recipe = connectorById("aimlapi");
    expect(recipe).toMatchObject({
      label: "AI/ML API",
      category: "search",
      auth: "api_key",
      requiresEnv: ["AIMLAPI_API_KEY"],
      publisher: "vendor",
      server: { url: AIMLAPI_MCP_URL, authTokenEnv: "AIMLAPI_API_KEY" },
    });
    expect(recipe!.server.command).toBeUndefined();
    // Paid and free tools are stated before the user adds it.
    expect(recipe!.setupNote).toMatch(/lookups and account checks are free/);
    expect(recipe!.setupNote).toMatch(/billed pay-as-you-go/);
  });

  it("is added only on request, and writes the key's variable name, never a key", () => {
    expect(configuredServers("user", { env })).toEqual([]);
    env.AIMLAPI_API_KEY = SYNTHETIC_KEY;
    const result = addConnector("aimlapi", "user", { env });
    expect(result.ok).toBe(true);
    expect(result.note).toContain("AIMLAPI_API_KEY");
    expect(configuredServers("user", { env })).toEqual([
      { name: "aimlapi", url: AIMLAPI_MCP_URL, authTokenEnv: "AIMLAPI_API_KEY" },
    ]);
    expect(JSON.stringify(configuredServers("user", { env }))).not.toContain(SYNTHETIC_KEY);
  });

  it("sends the key only to mcp.aimlapi.com", async () => {
    const entry = addedEntry();
    env.AIMLAPI_API_KEY = SYNTHETIC_KEY;
    const sent: SentRequest[] = [];
    vi.stubGlobal(
      "fetch",
      recordingFetch(sent, (_url, body) => {
        if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
        const result =
          body.method === "tools/list"
            ? { tools: [] }
            : {
                protocolVersion: "2025-03-26",
                capabilities: {},
                serverInfo: { name: "synthetic", version: "0" },
              };
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), {
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const client = createChatMcpClient(entry, env);
    try {
      await client.listTools();
    } finally {
      await client.close?.();
    }
    expect(sent.length).toBeGreaterThan(0);
    for (const request of sent) {
      expect(new URL(request.url).host).toBe("mcp.aimlapi.com");
      expect(request.authorization).toBe(`Bearer ${SYNTHETIC_KEY}`);
    }
  });

  it("does not follow a redirect off mcp.aimlapi.com, so the key never reaches another host", async () => {
    const entry = addedEntry();
    env.AIMLAPI_API_KEY = SYNTHETIC_KEY;
    const sent: SentRequest[] = [];
    vi.stubGlobal(
      "fetch",
      recordingFetch(sent, (url) =>
        url.host === "mcp.aimlapi.com"
          ? new Response(null, {
              status: 307,
              headers: { location: "https://elsewhere.example/mcp" },
            })
          : new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
      ),
    );
    const client = createChatMcpClient(entry, env);
    try {
      await expect(client.listTools()).rejects.toThrow();
    } finally {
      await client.close?.();
    }
    expect(sent.length).toBeGreaterThan(0);
    for (const request of sent) {
      expect(new URL(request.url).host).toBe("mcp.aimlapi.com");
      expect(["error", "manual"]).toContain(request.redirect);
    }
    expect(
      sent.some(
        (request) =>
          request.authorization?.includes(SYNTHETIC_KEY) &&
          new URL(request.url).host !== "mcp.aimlapi.com",
      ),
    ).toBe(false);
  });
});
