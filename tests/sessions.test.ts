import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CardService,
  ConversationSessionService,
  DeckService,
} from "../src/database";
import { DomainError } from "../src/domain";

describe("ConversationSessionService lifecycle", () => {
  function drawFixture() {
    const database = new Database(":memory:");
    const ids = ["deck-1", "card-1", "session-1", "draw-1", "draw-2", "draw-3"];
    const makeId = () => ids.shift()!;
    const now = () => new Date("2026-12-10T06:19:00Z");
    new DeckService(database, now, makeId).create("owner-1", {
      name: "Closer conversations",
      description: null,
      catalog_origin: "custom",
      access_scope: "private",
    });
    const cards = new CardService(database, now, makeId);
    cards.create("owner-1", {
      deck_id: "deck-1",
      question: "What feels important today?",
      depth: "gentle",
      topics: ["connection"],
      relationship_contexts: ["partners"],
      estimated_minutes: 5,
      origin: "custom",
    });
    const service = new ConversationSessionService(database, now, makeId);
    const session = service.create("owner-1", {
      effective_at: "2026-12-09T22:19:00-08:00",
      timezone: "America/Los_Angeles",
    });
    return { cards, database, service, session };
  }

  it("creates, reads, updates, and deletes an owner-scoped session", () => {
    const service = new ConversationSessionService(
      new Database(":memory:"),
      () => new Date("2026-12-10T05:49:00Z"),
      () => "session-1",
    );
    const created = service.create("owner-1", {
      effective_at: "2026-12-09T21:49:00-08:00",
      timezone: "America/Los_Angeles",
      participant_labels: ["Geoff", "Freedom"],
      private_reflection: "Sensitive",
    });
    expect(service.get("owner-1", created.id)).toEqual(created);
    expect(
      service.update("owner-1", created.id, { private_reflection: null }),
    ).toMatchObject({
      private_reflection: null,
    });
    expect(() => service.get("owner-2", created.id)).toThrow(DomainError);
    expect(service.delete("owner-1", created.id)).toEqual({
      id: "session-1",
      deleted: true,
    });
    expect(() => service.get("owner-1", created.id)).toThrow(DomainError);
  });

  it("preserves omitted fields in partial updates", () => {
    const service = new ConversationSessionService(
      new Database(":memory:"),
      () => new Date("2026-12-10T07:49:00Z"),
      () => "session-1",
    );
    const created = service.create("owner-1", {
      effective_at: "2026-12-10T08:00:00-08:00",
      timezone: "America/Los_Angeles",
      participant_labels: ["Geoff", "Freedom"],
      private_reflection: "Sensitive",
    });

    expect(
      service.update("owner-1", created.id, { timezone: "UTC" }),
    ).toMatchObject({
      timezone: "UTC",
      participant_labels: ["Geoff", "Freedom"],
      private_reflection: "Sensitive",
    });
    expect(() => service.update("owner-1", created.id, {})).toThrow(
      "Patch must contain a field",
    );
  });

  it("rejects explicit undefined patch fields", () => {
    const service = new ConversationSessionService(
      new Database(":memory:"),
      () => new Date("2026-12-10T08:19:00Z"),
      () => "session-1",
    );
    const created = service.create("owner-1", {
      effective_at: "2026-12-10T08:00:00-08:00",
      timezone: "America/Los_Angeles",
      private_reflection: "Sensitive",
    });

    expect(() =>
      service.update("owner-1", created.id, {
        private_reflection: undefined,
      }),
    ).toThrowError(/cannot be undefined/);
    expect(service.get("owner-1", created.id).private_reflection).toBe(
      "Sensitive",
    );
  });

  it("rejects impossible effective calendar dates", () => {
    const service = new ConversationSessionService(new Database(":memory:"));

    expect(() =>
      service.create("owner-1", {
        effective_at: "2026-02-30T10:00:00Z",
        timezone: "UTC",
      }),
    ).toThrowError(/valid offset-bearing timestamp/);
  });

  it("lists deterministically with status filtering and pagination", () => {
    const database = new Database(":memory:");
    let id = 0;
    const service = new ConversationSessionService(
      database,
      () => new Date("2026-12-10T06:04:00Z"),
      () => `session-${++id}`,
    );
    const input = {
      effective_at: "2026-12-09T22:04:00-08:00",
      timezone: "America/Los_Angeles",
    };
    service.create("owner-1", input);
    const completed = service.create("owner-1", input);
    service.complete("owner-1", completed.id);
    service.create("owner-1", input);
    service.create("owner-2", input);

    const first = service.list("owner-1", { limit: 2 });
    expect(first.items.map((session) => session.id)).toEqual([
      "session-1",
      "session-2",
    ]);
    expect(first.next_cursor).toEqual(expect.any(String));
    expect(
      service.list("owner-1", { limit: 2, cursor: first.next_cursor }),
    ).toMatchObject({ items: [{ id: "session-3" }], next_cursor: null });
    expect(service.list("owner-1", { status: "completed" }).items).toEqual([
      expect.objectContaining({ id: "session-2", status: "completed" }),
    ]);
  });

  it("completes once and rejects later updates without changing state", () => {
    const service = new ConversationSessionService(
      new Database(":memory:"),
      () => new Date("2026-12-10T06:04:00Z"),
      () => "session-1",
    );
    const created = service.create("owner-1", {
      effective_at: "2026-12-09T22:04:00-08:00",
      timezone: "America/Los_Angeles",
    });
    expect(service.complete("owner-1", created.id).status).toBe("completed");
    expect(() =>
      service.update("owner-1", created.id, { timezone: "UTC" }),
    ).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
    expect(() => service.complete("owner-1", created.id)).toThrowError(
      expect.objectContaining({ code: "CONFLICT" }),
    );
    expect(service.get("owner-1", created.id)).toMatchObject({
      status: "completed",
      timezone: "America/Los_Angeles",
    });
  });

  it("rejects malformed list queries", () => {
    const service = new ConversationSessionService(new Database(":memory:"));
    for (const query of [
      { limit: 0 },
      { status: "paused" },
      { cursor: "malformed" },
      { unexpected: true },
    ]) {
      expect(() => service.list("owner-1", query)).toThrowError(
        expect.objectContaining({ code: "VALIDATION_ERROR" }),
      );
    }
  });

  it("reuses the current unhandled draw until it is skipped", () => {
    const { service, session } = drawFixture();
    const first = service.draw("owner-1", session.id, {
      idempotency_key: "first-request",
    });
    const reused = service.draw("owner-1", session.id, {
      idempotency_key: "second-request",
    });

    expect(reused.draw).toEqual(first.draw);
    expect(service.currentDraw("owner-1", session.id)).toEqual(first.draw);
    expect(
      service.skipDraw("owner-1", session.id, {
        draw_id: first.draw.id,
        idempotency_key: "skip-first",
      }).status,
    ).toBe("skipped");
    expect(service.currentDraw("owner-1", session.id)).toBeNull();
    expect(
      service.draw("owner-1", session.id, {
        idempotency_key: "after-skip",
      }).draw.id,
    ).toBe("draw-2");
    expect(
      service.draw("owner-1", session.id, {
        idempotency_key: "second-request",
      }).draw,
    ).toEqual(first.draw);
  });

  it("rejects reused draw keys with different filters", () => {
    const { service, session } = drawFixture();
    service.draw("owner-1", session.id, {
      idempotency_key: "same-request",
      include_topics: ["connection"],
    });

    expect(() =>
      service.draw("owner-1", session.id, {
        idempotency_key: "same-request",
        include_topics: ["play"],
      }),
    ).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
  });

  it("replays skips and preserves exhaustion explanations", () => {
    const { service, session } = drawFixture();
    const first = service.draw("owner-1", session.id, {
      idempotency_key: "first-request",
    }).draw;
    const skipInput = {
      draw_id: first.id,
      idempotency_key: "skip-first",
    };
    const skipped = service.skipDraw("owner-1", session.id, skipInput);
    expect(service.skipDraw("owner-1", session.id, skipInput)).toEqual(skipped);

    const exhausted = service.draw("owner-1", session.id, {
      idempotency_key: "exhausted",
    });
    expect(exhausted.exhaustion_explanation).toMatch(/recent draws/);
    expect(
      service.draw("owner-1", session.id, {
        idempotency_key: "reuse-exhausted",
      }),
    ).toEqual(exhausted);
  });

  it("validates caller retry keys before internal namespacing", () => {
    const { service, session } = drawFixture();
    expect(() =>
      service.draw("owner-1", session.id, { idempotency_key: "" }),
    ).toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
    expect(
      service.draw("owner-1", session.id, { idempotency_key: "x".repeat(200) })
        .draw.id,
    ).toBe("draw-1");
  });

  it("rejects cross-session draws and draws after completion", () => {
    const { service, session } = drawFixture();
    const draw = service.draw("owner-1", session.id, {
      idempotency_key: "first-request",
    }).draw;
    expect(() =>
      service.skipDraw("owner-2", session.id, {
        draw_id: draw.id,
        idempotency_key: "wrong-owner",
      }),
    ).toThrowError(expect.objectContaining({ code: "NOT_FOUND" }));
    service.complete("owner-1", session.id);
    expect(() =>
      service.draw("owner-1", session.id, { idempotency_key: "too-late" }),
    ).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
  });

  it("adds by draw or card id with one immutable snapshot per addition", () => {
    const { service, session } = drawFixture();
    const draw = service.draw("owner-1", session.id, {
      idempotency_key: "first-request",
    }).draw;
    const fromDraw = service.addCard("owner-1", session.id, {
      draw_id: draw.id,
      idempotency_key: "use-draw",
    });
    expect(fromDraw).toMatchObject({
      draw_id: draw.id,
      card_id: "card-1",
      card_snapshot: { question: "What feels important today?" },
    });
    expect(service.currentDraw("owner-1", session.id)).toBeNull();
    expect(
      service.addCard("owner-1", session.id, {
        draw_id: draw.id,
        idempotency_key: "use-draw",
      }),
    ).toEqual(fromDraw);

    const fromCard = service.addCard("owner-1", session.id, {
      card_id: "card-1",
      idempotency_key: "use-card",
    });
    expect(fromCard.draw_id).toBeNull();
    expect(service.listCards("owner-1", session.id)).toEqual([
      fromDraw,
      fromCard,
    ]);
  });

  it("rejects invalid card additions without changing the session", () => {
    const { service, session } = drawFixture();
    const draw = service.draw("owner-1", session.id, {
      idempotency_key: "first-request",
    }).draw;
    for (const input of [
      { idempotency_key: "neither" },
      { draw_id: draw.id, card_id: "card-1", idempotency_key: "both" },
    ]) {
      expect(() => service.addCard("owner-1", session.id, input)).toThrowError(
        expect.objectContaining({ code: "VALIDATION_ERROR" }),
      );
    }
    expect(service.currentDraw("owner-1", session.id)).toEqual(draw);
  });

  it("preserves card history and excludes reflection from shared materials", () => {
    const { cards, service, session } = drawFixture();
    service.update("owner-1", session.id, {
      participant_labels: ["Geoff", "Freedom"],
      private_reflection: "Never share this",
    });
    const addition = service.addCard("owner-1", session.id, {
      card_id: "card-1",
      idempotency_key: "historical-card",
    });
    cards.update("owner-1", "card-1", { question: "Edited question" });
    cards.archive("owner-1", "card-1");

    expect(service.listCards("owner-1", session.id)).toEqual([addition]);
    const materials = service.sharedMaterials("owner-1", session.id);
    expect(materials.cards[0]?.card_snapshot.question).toBe(
      "What feels important today?",
    );
    expect(materials).toMatchObject({
      id: session.id,
      participant_labels: ["Geoff", "Freedom"],
    });
    expect(materials).not.toHaveProperty("private_reflection");
    expect(materials).not.toHaveProperty("owner_id");
    expect(materials.cards[0]).not.toHaveProperty("owner_id");
    expect(materials.cards[0]?.card_snapshot).not.toHaveProperty("owner_id");
  });

  it("deletes session-owned children without deleting cards or decks", () => {
    const { cards, database, service, session } = drawFixture();
    const draw = service.draw("owner-1", session.id, {
      idempotency_key: "cascade-draw",
    }).draw;
    service.addCard("owner-1", session.id, {
      draw_id: draw.id,
      idempotency_key: "cascade-card",
    });
    service.update("owner-1", session.id, {
      private_reflection: "Delete with the session",
    });

    service.delete("owner-1", session.id);

    expect(
      database.prepare("SELECT COUNT(*) AS count FROM session_cards").get(),
    ).toEqual({ count: 0 });
    expect(
      database.prepare("SELECT COUNT(*) AS count FROM card_draws").get(),
    ).toEqual({ count: 0 });
    expect(
      database
        .prepare("SELECT COUNT(*) AS count FROM session_draw_receipts")
        .get(),
    ).toEqual({ count: 0 });
    expect(cards.get("owner-1", "card-1").question).toBe(
      "What feels important today?",
    );
    expect(
      database.prepare("SELECT COUNT(*) AS count FROM decks").get(),
    ).toEqual({ count: 1 });
  });

  it("scopes retry keys by operation and safely replays writes", () => {
    const { database, service, session } = drawFixture();
    const draw = service.draw("owner-1", session.id, {
      idempotency_key: "shared-retry-key",
    }).draw;
    service.skipDraw("owner-1", session.id, {
      draw_id: draw.id,
      idempotency_key: "shared-retry-key",
    });

    const firstWriter = new ConversationSessionService(
      database,
      undefined,
      () => "addition-1",
    );
    const secondWriter = new ConversationSessionService(
      database,
      undefined,
      () => "addition-2",
    );
    const input = {
      card_id: "card-1",
      idempotency_key: "shared-retry-key",
    };
    const first = firstWriter.addCard("owner-1", session.id, input);
    expect(secondWriter.addCard("owner-1", session.id, input)).toEqual(first);
    expect(service.listCards("owner-1", session.id)).toEqual([first]);
  });

  it("persists sessions, reflections, draws, and snapshots across reopen", () => {
    const directory = mkdtempSync(join(tmpdir(), "love-goblin-session-"));
    const filename = join(directory, "sessions.sqlite");
    try {
      const database = new Database(filename);
      const ids = ["deck-1", "card-1", "session-1", "draw-1", "addition-1"];
      const makeId = () => ids.shift()!;
      const now = () => new Date("2026-12-10T07:19:00Z");
      new DeckService(database, now, makeId).create("owner-1", {
        name: "Persistent deck",
        description: null,
        catalog_origin: "custom",
        access_scope: "private",
      });
      new CardService(database, now, makeId).create("owner-1", {
        deck_id: "deck-1",
        question: "What should remain?",
        depth: "gentle",
        topics: ["connection"],
        relationship_contexts: ["partners"],
        estimated_minutes: 5,
        origin: "custom",
      });
      const service = new ConversationSessionService(database, now, makeId);
      const session = service.create("owner-1", {
        effective_at: "2026-12-09T23:19:00-08:00",
        timezone: "America/Los_Angeles",
        private_reflection: "Persist privately",
      });
      const draw = service.draw("owner-1", session.id, {
        idempotency_key: "persistent-draw",
      }).draw;
      const addition = service.addCard("owner-1", session.id, {
        draw_id: draw.id,
        idempotency_key: "persistent-addition",
      });
      database.close();

      const reopened = new Database(filename);
      const reopenedService = new ConversationSessionService(reopened);
      expect(reopenedService.get("owner-1", session.id)).toEqual(session);
      expect(reopenedService.listCards("owner-1", session.id)).toEqual([
        addition,
      ]);
      expect(reopenedService.currentDraw("owner-1", session.id)).toBeNull();
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([
    [
      "timestamp without offset",
      { effective_at: "2026-12-10T05:49:00", timezone: "UTC" },
    ],
    [
      "invalid timezone",
      { effective_at: "2026-12-10T05:49:00Z", timezone: "Pacific" },
    ],
  ])("rejects %s", (_name, input) => {
    const service = new ConversationSessionService(new Database(":memory:"));
    expect(() => service.create("owner-1", input)).toThrow(DomainError);
  });
});
