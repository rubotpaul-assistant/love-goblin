import { afterEach, describe, expect, it } from "vitest";
import { createHttpServer, listenOnLoopback } from "../src/http";

const servers: ReturnType<typeof createHttpServer>[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(async (server) => server.close()));
});

function makeServer() {
  const server = createHttpServer({
    allowedOrigins: ["http://127.0.0.1:4173"],
  });
  servers.push(server);
  return server;
}

describe("local HTTP foundation", () => {
  it("serves structured health and allowed-origin CORS", async () => {
    const response = await makeServer().inject({
      method: "GET",
      url: "/health",
      headers: { origin: "http://127.0.0.1:4173" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, data: { status: "ready" } });
    expect(response.headers["access-control-allow-origin"]).toBe(
      "http://127.0.0.1:4173",
    );
  });

  it("rejects an untrusted origin", async () => {
    const response = await makeServer().inject({
      method: "GET",
      url: "/health",
      headers: { origin: "https://attacker.example" },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("UNAUTHORIZED");
  });

  it("protects originless mutations and permits the local client header", async () => {
    const server = makeServer();
    server.post("/probe", async () => ({ ok: true }));
    const rejected = await server.inject({ method: "POST", url: "/probe" });
    expect(rejected.statusCode).toBe(403);
    const accepted = await server.inject({
      method: "POST",
      url: "/probe",
      headers: { "x-love-goblin-client": "local" },
    });
    expect(accepted.statusCode).toBe(200);
  });

  it("handles preflight and advertises idempotency", async () => {
    const response = await makeServer().inject({
      method: "OPTIONS",
      url: "/anything",
      headers: { origin: "http://127.0.0.1:4173" },
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-headers"]).toContain(
      "Idempotency-Key",
    );
  });

  it("rejects non-http configured origins", () => {
    expect(() =>
      createHttpServer({ allowedOrigins: ["file:///tmp/ui"] }),
    ).toThrow("Unsupported HTTP origin protocol");
  });

  it("binds only to loopback", async () => {
    const server = makeServer();
    const address = await listenOnLoopback(server, 0);
    expect(new URL(address).hostname).toBe("127.0.0.1");
  });
});
