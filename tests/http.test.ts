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

  it("permits mutations from the companion's default listener origin", async () => {
    const server = createHttpServer();
    servers.push(server);
    server.post("/probe", async () => ({ ok: true }));

    const response = await server.inject({
      method: "POST",
      url: "/probe",
      headers: { origin: "http://127.0.0.1:3000" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe(
      "http://127.0.0.1:3000",
    );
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

  it("durably replays companion creation requests and rejects changed payloads", async () => {
    const database = new Database(":memory:");
    const server = createHttpServer({ database, ownerId: "alice" });
    servers.push(server);
    const headers = {
      "x-love-goblin-client": "local",
      "idempotency-key": "create-deck-once",
    };
    const payload = {
      name: "Us",
      description: null,
      catalog_origin: "custom",
      access_scope: "private",
    };

    const first = await server.inject({
      method: "POST",
      url: "/decks",
      headers,
      payload,
    });
    const replay = await server.inject({
      method: "POST",
      url: "/decks",
      headers,
      payload,
    });
    expect(replay.json().data).toEqual(first.json().data);
    expect(
      database
        .prepare("SELECT COUNT(*) AS count FROM decks WHERE owner_id = ?")
        .get("alice"),
    ).toEqual({ count: 1 });

    const conflict = await server.inject({
      method: "POST",
      url: "/decks",
      headers,
      payload: { ...payload, name: "Changed" },
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error).toMatchObject({
      code: "CONFLICT",
      field: "idempotency_key",
    });
  });

  it("serves the companion shell and persisted owner-scoped browsing data", async () => {
    const database = new Database(":memory:");
    const decks = new DeckService(database);
    const aliceDeck = decks.create("alice", {
      name: "Sunday check-in",
      description: null,
      catalog_origin: "custom",
      access_scope: "private",
    });
    decks.create("bob", {
      name: "Bob only",
      description: null,
      catalog_origin: "custom",
      access_scope: "private",
    });
    const server = createHttpServer({ database, ownerId: "alice" });
    servers.push(server);
    const headers = { "x-love-goblin-client": "local" };
    await server.inject({
      method: "POST",
      url: "/cards",
      headers,
      payload: {
        deck_id: aliceDeck.id,
        question: "What felt gentle today?",
        depth: "light",
        topics: ["care"],
        relationship_contexts: ["partners"],
        estimated_minutes: 5,
        origin: "custom",
      },
    });

    const shell = await server.inject({ method: "GET", url: "/" });
    expect(shell.statusCode).toBe(200);
    expect(shell.headers["content-type"]).toContain("text/html");
    expect(shell.body).toContain("Love Goblin");
    expect(shell.body).toContain("New deck name");
    expect(shell.body).toContain("New card question");
    expect(shell.body).toContain("Filter cards by depth");
    expect(shell.body).toContain("Draw a card");
    expect(shell.body).toContain("Add to favorites");
    expect(shell.body).toContain("Session history");
    expect(shell.body).toContain("Private reflection");
    expect(shell.body).toContain("Idempotency-Key");
    expect(shell.body).not.toContain("What felt gentle today?");

    const deckPage = await server.inject({ method: "GET", url: "/api/decks" });
    expect(
      deckPage.json().data.items.map((deck: { name: string }) => deck.name),
    ).toEqual(["Sunday check-in"]);
    const cardPage = await server.inject({
      method: "GET",
      url: `/api/cards?deck_id=${aliceDeck.id}`,
    });
    expect(cardPage.json().data.items).toHaveLength(1);
    expect(cardPage.json().data.items[0].question).toBe(
      "What felt gentle today?",
    );
    const filtered = await server.inject({
      method: "GET",
      url: `/api/cards?deck_id=${aliceDeck.id}&depth=deep`,
    });
    expect(filtered.json().data.items).toEqual([]);

    const draw = await server.inject({
      method: "POST",
      url: "/api/draws",
      headers,
      payload: {
        deck_id: aliceDeck.id,
        idempotency_key: "http-draw",
      },
    });
    expect(draw.statusCode).toBe(200);
    const drawn = draw.json().data.draw as { id: string; card_id: string };
    const favorited = await server.inject({
      method: "POST",
      url: "/api/favorites",
      headers,
      payload: {
        card_id: drawn.card_id,
        favorite: true,
        idempotency_key: "http-favorite",
      },
    });
    expect(favorited.json().data.favorite).toBe(true);
    const favorites = await server.inject({
      method: "GET",
      url: "/api/favorites",
    });
    expect(favorites.json().data.items).toHaveLength(1);
    const skipped = await server.inject({
      method: "POST",
      url: `/api/draws/${drawn.id}/skip`,
      headers,
      payload: {
        draw_id: drawn.id,
        idempotency_key: "http-skip",
      },
    });
    expect(skipped.json().data.status).toBe("skipped");
  });

  it("keeps private reflections out of session history and shared materials", async () => {
    const database = new Database(":memory:");
    const server = createHttpServer({ database, ownerId: "alice" });
    servers.push(server);
    const created = await server.inject({
      method: "POST",
      url: "/api/sessions",
      headers: { "x-love-goblin-client": "local" },
      payload: {
        effective_at: "2026-12-10T12:00:00-08:00",
        timezone: "America/Los_Angeles",
        participant_labels: ["Partner"],
        private_reflection: "Owner-only thought",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.body).not.toContain("Owner-only thought");
    expect(created.body).not.toContain("owner_id");
    const id = created.json().data.id as string;

    const history = await server.inject({
      method: "GET",
      url: "/api/sessions",
    });
    expect(history.statusCode).toBe(200);
    expect(history.body).not.toContain("Owner-only thought");
    expect(history.body).not.toContain("private_reflection");
    expect(history.body).not.toContain("owner_id");

    const shared = await server.inject({
      method: "GET",
      url: `/api/sessions/${id}/shared`,
    });
    expect(shared.statusCode).toBe(200);
    expect(shared.body).not.toContain("Owner-only thought");
    expect(shared.body).not.toContain("owner_id");
  });

  it("manages invitation settings and inbox through owner-scoped routes", async () => {
    const server = createHttpServer({
      database: new Database(":memory:"),
      ownerId: "alice",
    });
    servers.push(server);
    const headers = { "x-love-goblin-client": "local" };
    const created = await server.inject({
      method: "POST",
      url: "/api/invitation-schedules",
      headers,
      payload: {
        idempotency_key: "http-schedule-create",
        days_of_week: [4],
        local_time: "18:30",
        timezone: "America/Los_Angeles",
        enabled: true,
        quiet_hours: null,
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().data.id as string;

    const listed = await server.inject({
      method: "GET",
      url: "/api/invitation-schedules?enabled=true&limit=10",
    });
    expect(listed.json().data.items).toHaveLength(1);
    const unfiltered = await server.inject({
      method: "GET",
      url: "/api/invitation-schedules",
    });
    expect(unfiltered.json().data.items).toHaveLength(1);
    const paused = await server.inject({
      method: "PATCH",
      url: `/api/invitation-schedules/${id}`,
      headers,
      payload: {
        idempotency_key: "http-schedule-pause",
        enabled: false,
      },
    });
    expect(paused.json().data.enabled).toBe(false);
    const disabled = await server.inject({
      method: "GET",
      url: "/api/invitation-schedules?enabled=false",
    });
    expect(disabled.json().data.items).toHaveLength(1);

    const evaluated = await server.inject({
      method: "POST",
      url: "/api/invitations/evaluate",
      headers,
      payload: {},
    });
    expect(evaluated.json().data.items).toEqual([]);
    const inbox = await server.inject({
      method: "GET",
      url: "/api/invitations?limit=10",
    });
    expect(inbox.json().data.items).toEqual([]);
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
