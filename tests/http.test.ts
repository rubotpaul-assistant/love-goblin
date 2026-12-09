import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { createHttpServer, listenOnLoopback } from "../src/http";
import { DeckService } from "../src/database";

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

  it("exposes owner-scoped deck workflows with structured errors", async () => {
    const database = new Database(":memory:");
    const bobDeck = new DeckService(database).create("bob", {
      name: "Bob's deck",
      description: null,
      catalog_origin: "custom",
      access_scope: "private",
    });
    const server = createHttpServer({
      allowedOrigins: ["http://127.0.0.1:4173"],
      database,
      ownerId: "alice",
    });
    servers.push(server);
    const headers = { "x-love-goblin-client": "local" };
    const created = await server.inject({
      method: "POST",
      url: "/decks",
      headers,
      payload: {
        name: "Us",
        description: null,
        catalog_origin: "custom",
        access_scope: "private",
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().data.id as string;
    const fetched = await server.inject({
      method: "GET",
      url: `/decks/${id}`,
    });
    expect(fetched.json().data.name).toBe("Us");
    const hidden = await server.inject({
      method: "GET",
      url: `/decks/${bobDeck.id}`,
    });
    expect(hidden.statusCode).toBe(404);
    expect(hidden.json().error).toMatchObject({ code: "NOT_FOUND" });

    const updated = await server.inject({
      method: "PATCH",
      url: `/decks/${id}`,
      headers,
      payload: { description: "Our questions" },
    });
    expect(updated.json().data.description).toBe("Our questions");

    const cardCreated = await server.inject({
      method: "POST",
      url: "/cards",
      headers,
      payload: {
        deck_id: id,
        question: "What made you smile today?",
        depth: "light",
        topics: ["joy"],
        relationship_contexts: ["partners"],
        estimated_minutes: 5,
        origin: "custom",
      },
    });
    expect(cardCreated.statusCode).toBe(201);
    const cardId = cardCreated.json().data.id as string;
    const cardFetched = await server.inject({
      method: "GET",
      url: `/cards/${cardId}`,
    });
    expect(cardFetched.json().data.question).toBe("What made you smile today?");
    const cardUpdated = await server.inject({
      method: "PATCH",
      url: `/cards/${cardId}`,
      headers,
      payload: { estimated_minutes: 8 },
    });
    expect(cardUpdated.json().data.estimated_minutes).toBe(8);
    const cardArchived = await server.inject({
      method: "POST",
      url: `/cards/${cardId}/archive`,
      headers,
    });
    expect(cardArchived.json().data.active).toBe(false);
    const cardDeleted = await server.inject({
      method: "DELETE",
      url: `/cards/${cardId}`,
      headers,
    });
    expect(cardDeleted.json().data).toEqual({ id: cardId, deleted: true });

    const archived = await server.inject({
      method: "POST",
      url: `/decks/${id}/archive`,
      headers,
    });
    expect(archived.json().data.archived).toBe(true);
    const deleted = await server.inject({
      method: "DELETE",
      url: `/decks/${id}`,
      headers,
    });
    expect(deleted.json().data).toEqual({ id, deleted: true });
  });

  it("maps validation failures without exposing internal details", async () => {
    const server = createHttpServer({
      database: new Database(":memory:"),
    });
    servers.push(server);
    const response = await server.inject({
      method: "POST",
      url: "/decks",
      headers: { "x-love-goblin-client": "local" },
      payload: {},
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatchObject({
      code: "VALIDATION_ERROR",
      field: "name",
    });
  });

  it("preserves Fastify client-error status codes", async () => {
    const server = createHttpServer({ database: new Database(":memory:") });
    servers.push(server);
    const response = await server.inject({
      method: "POST",
      url: "/decks",
      headers: {
        "content-type": "application/json",
        "x-love-goblin-client": "local",
      },
      payload: "{",
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("INVALID_REQUEST");
  });
});
