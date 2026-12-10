import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CardService, DeckService, DomainError } from "../src";
import { describe, expect, it } from "vitest";

const deckInput = {
  name: "Closer conversations",
  description: null,
  catalog_origin: "custom" as const,
  access_scope: "private" as const,
};

function fixture(random: () => number = () => 0) {
  const database = new Database(":memory:");
  let nextId = 0;
  const decks = new DeckService(
    database,
    () => new Date(0),
    () => "deck-1",
  );
  const cards = new CardService(
    database,
    () => new Date(1000),
    () => `card-${++nextId}`,
    random,
  );
  decks.create("owner-1", deckInput);
  for (const question of ["First", "Second", "Third"]) {
    cards.create("owner-1", {
      deck_id: "deck-1",
      question,
      depth: "gentle",
      topics: ["connection", "reflection"],
      relationship_contexts: ["partners"],
      estimated_minutes: 5,
      origin: "custom",
    });
  }
  return { cards };
}

describe("CardService discovery", () => {
  it("paginates deterministically without leaking another owner's cards", () => {
    const { cards } = fixture();
    const first = cards.list("owner-1", { limit: 2 });
    expect(first.items.map((card) => card.id)).toEqual(["card-1", "card-2"]);
    expect(first.next_cursor).toEqual(expect.any(String));
    expect(
      cards.list("owner-1", { limit: 2, cursor: first.next_cursor }),
    ).toEqual({
      items: [expect.objectContaining({ id: "card-3" })],
      next_cursor: null,
    });
    expect(cards.list("owner-2", {})).toEqual({ items: [], next_cursor: null });
  });

  it("rejects malformed cursors and invalid limits", () => {
    const { cards } = fixture();
    for (const query of [
      { limit: 0 },
      { limit: 101 },
      { limit: 1.5 },
      { cursor: "not-a-valid-cursor" },
      { cursor: Buffer.from(JSON.stringify({})).toString("base64url") },
    ]) {
      expect(() => cards.list("owner-1", query)).toThrowError(
        expect.objectContaining<Partial<DomainError>>({
          code: "VALIDATION_ERROR",
        }),
      );
    }
  });

  it("applies all include topics and any excluded topic", () => {
    const { cards } = fixture();
    expect(
      cards.list("owner-1", {
        include_topics: ["connection", "reflection"],
        exclude_topics: ["conflict"],
      }).items,
    ).toHaveLength(3);
    expect(
      cards.list("owner-1", { include_topics: ["connection", "missing"] })
        .items,
    ).toEqual([]);
    expect(
      cards.list("owner-1", { exclude_topics: ["reflection", "missing"] })
        .items,
    ).toEqual([]);
    expect(
      cards.list("owner-1", { relationship_context: "friends" }).items,
    ).toEqual([]);
    expect(cards.list("owner-1", { max_estimated_minutes: 4 }).items).toEqual(
      [],
    );
  });
});

describe("CardService draws", () => {
  it("uses the injected random source to choose among non-recent cards", () => {
    const { cards } = fixture(() => 0.99);

    expect(
      cards.draw("owner-1", { idempotency_key: "seeded-random" }).draw.card_id,
    ).toBe("card-3");
  });

  it("selects from every eligible page rather than only the first 100 cards", () => {
    const database = new Database(":memory:");
    let nextId = 0;
    const decks = new DeckService(
      database,
      () => new Date(0),
      () => "deck-many",
    );
    const cards = new CardService(
      database,
      () => new Date(1000),
      () => `item-${String(++nextId).padStart(3, "0")}`,
      () => 0.999,
    );
    decks.create("owner-1", deckInput);
    for (let index = 0; index < 101; index += 1) {
      cards.create("owner-1", {
        deck_id: "deck-many",
        question: `Question ${index + 1}`,
        depth: "gentle",
        topics: ["connection"],
        relationship_contexts: ["partners"],
        estimated_minutes: 5,
        origin: "custom",
      });
    }

    expect(
      cards.draw("owner-1", { idempotency_key: "all-pages" }).draw.card_id,
    ).toBe("item-101");
  });

  it("avoids recent cards and falls back to the least recently drawn card", () => {
    const { cards } = fixture();

    const first = cards.draw("owner-1", {
      idempotency_key: "draw-1",
      deck_id: "deck-1",
    });
    const second = cards.draw("owner-1", {
      idempotency_key: "draw-2",
      deck_id: "deck-1",
    });
    const third = cards.draw("owner-1", {
      idempotency_key: "draw-3",
      deck_id: "deck-1",
    });
    const fourth = cards.draw("owner-1", {
      idempotency_key: "draw-4",
      deck_id: "deck-1",
    });

    expect([
      first.draw.card_id,
      second.draw.card_id,
      third.draw.card_id,
    ]).toEqual(["card-1", "card-2", "card-3"]);
    expect(first.exhaustion_explanation).toBeNull();
    expect(fourth.draw.card_id).toBe("card-1");
    expect(fourth.exhaustion_explanation).toMatch(/recent/i);
    expect(
      cards.draw("owner-1", {
        idempotency_key: "draw-4",
        deck_id: "deck-1",
      }),
    ).toEqual(fourth);
  });

  it("uses insertion order when fixed timestamps and opaque IDs do not sort chronologically", () => {
    const database = new Database(":memory:");
    const ids = ["deck-fixed", "card-a", "card-b", "z-draw", "a-draw"];
    const makeId = () => ids.shift()!;
    const decks = new DeckService(database, () => new Date(0), makeId);
    const cards = new CardService(
      database,
      () => new Date(1000),
      makeId,
      () => 0,
    );
    decks.create("owner-1", deckInput);
    for (const question of ["First", "Second"]) {
      cards.create("owner-1", {
        deck_id: "deck-fixed",
        question,
        depth: "gentle",
        topics: ["connection"],
        relationship_contexts: ["partners"],
        estimated_minutes: 5,
        origin: "custom",
      });
    }

    expect(
      cards.draw("owner-1", { idempotency_key: "fixed-1" }).draw.card_id,
    ).toBe("card-a");
    expect(
      cards.draw("owner-1", { idempotency_key: "fixed-2" }).draw.card_id,
    ).toBe("card-b");
    expect(
      database
        .prepare(
          "SELECT id FROM card_draws WHERE owner_id = ? ORDER BY draw_order DESC",
        )
        .all("owner-1"),
    ).toEqual([{ id: "a-draw" }, { id: "z-draw" }]);
  });

  it("persists an immutable snapshot and rejects a draw with no hard-filter match", () => {
    const { cards } = fixture();
    const result = cards.draw("owner-1", {
      idempotency_key: "snapshot-draw",
      include_topics: ["connection"],
    });

    cards.update("owner-1", result.draw.card_id, {
      question: "Edited after drawing",
    });
    expect(
      cards.getDraw("owner-1", result.draw.id).card_snapshot.question,
    ).toBe("First");
    expect(() =>
      cards.draw("owner-1", {
        idempotency_key: "no-match-draw",
        include_topics: ["missing"],
      }),
    ).toThrowError(
      expect.objectContaining<Partial<DomainError>>({ code: "NO_MATCH" }),
    );
  });

  it("replays an identical idempotent draw and rejects conflicting reuse", () => {
    const { cards } = fixture();
    const input = {
      idempotency_key: "stable-draw",
      relationship_context: "partners",
      depth: "gentle",
      max_estimated_minutes: 5,
      exclude_topics: ["conflict"],
    };

    const first = cards.draw("owner-1", input);
    expect(cards.draw("owner-1", input)).toEqual(first);
    expect(() =>
      cards.draw("owner-1", { ...input, depth: "deep" }),
    ).toThrowError(
      expect.objectContaining<Partial<DomainError>>({ code: "CONFLICT" }),
    );
  });

  it("serializes competing database connections before choosing a draw", () => {
    const directory = mkdtempSync(join(tmpdir(), "love-goblin-draw-"));
    const path = join(directory, "love.sqlite");

    try {
      const firstDatabase = new Database(path);
      const decks = new DeckService(
        firstDatabase,
        () => new Date(0),
        () => "deck-concurrent",
      );
      decks.create("owner-1", deckInput);
      let observedWriteTransaction = false;
      const firstCards = new CardService(
        firstDatabase,
        () => new Date(1000),
        () => {
          observedWriteTransaction = firstDatabase.inTransaction;
          return "card-concurrent";
        },
      );
      firstCards.create("owner-1", {
        deck_id: "deck-concurrent",
        question: "Can retries race?",
        depth: "gentle",
        topics: ["connection"],
        relationship_contexts: ["partners"],
        estimated_minutes: 5,
        origin: "custom",
      });
      const secondDatabase = new Database(path);
      const secondCards = new CardService(secondDatabase);
      const input = { idempotency_key: "competing-draw" };

      const first = firstCards.draw("owner-1", input);
      const replay = secondCards.draw("owner-1", input);

      expect(observedWriteTransaction).toBe(true);
      expect(replay).toEqual(first);
      expect(
        firstDatabase
          .prepare(
            "SELECT count(*) AS count FROM card_draws WHERE owner_id = ? AND idempotency_key = ?",
          )
          .get("owner-1", input.idempotency_key),
      ).toEqual({ count: 1 });
      secondDatabase.close();
      firstDatabase.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("skips an unhandled draw idempotently and isolates owners", () => {
    const { cards } = fixture();
    const draw = cards.draw("owner-1", { idempotency_key: "draw-to-skip" });
    const input = { draw_id: draw.draw.id, idempotency_key: "skip-1" };

    expect(cards.skip("owner-1", input).status).toBe("skipped");
    expect(cards.skip("owner-1", input).status).toBe("skipped");
    expect(() => cards.skip("owner-2", input)).toThrowError(
      expect.objectContaining<Partial<DomainError>>({ code: "NOT_FOUND" }),
    );
    expect(() =>
      cards.skip("owner-1", { ...input, draw_id: "another-draw" }),
    ).toThrowError(
      expect.objectContaining<Partial<DomainError>>({ code: "CONFLICT" }),
    );
  });
});

describe("CardService favorites", () => {
  it("explicitly sets and unsets a favorite with retry safety", () => {
    const { cards } = fixture();
    const set = {
      card_id: "card-1",
      favorite: true,
      idempotency_key: "favorite-set",
    };

    expect(cards.setFavorite("owner-1", set)).toEqual({
      card_id: "card-1",
      favorite: true,
      replayed: false,
    });
    expect(cards.setFavorite("owner-1", set).replayed).toBe(true);
    expect(cards.listFavorites("owner-1")).toEqual([
      expect.objectContaining({ owner_id: "owner-1", card_id: "card-1" }),
    ]);
    expect(cards.listFavorites("owner-2")).toEqual([]);

    cards.setFavorite("owner-1", {
      card_id: "card-1",
      favorite: false,
      idempotency_key: "favorite-unset",
    });
    expect(cards.listFavorites("owner-1")).toEqual([]);
    expect(() =>
      cards.setFavorite("owner-1", { ...set, favorite: false }),
    ).toThrowError(
      expect.objectContaining<Partial<DomainError>>({ code: "CONFLICT" }),
    );
  });

  it("keeps records and operation-scoped receipts after reopening the database", () => {
    const directory = mkdtempSync(join(tmpdir(), "love-goblin-"));
    const path = join(directory, "love.sqlite");

    try {
      const firstDatabase = new Database(path);
      const decks = new DeckService(
        firstDatabase,
        () => new Date(0),
        () => "deck-persisted",
      );
      const firstCards = new CardService(
        firstDatabase,
        () => new Date(1000),
        () => "card-persisted",
      );
      decks.create("owner-1", deckInput);
      firstCards.create("owner-1", {
        deck_id: "deck-persisted",
        question: "What should survive?",
        depth: "gentle",
        topics: ["connection"],
        relationship_contexts: ["partners"],
        estimated_minutes: 5,
        origin: "custom",
      });
      firstCards.setFavorite("owner-1", {
        card_id: "card-persisted",
        favorite: true,
        idempotency_key: "shared-key",
      });
      firstCards.draw("owner-1", { idempotency_key: "shared-key" });
      firstDatabase.close();

      const secondDatabase = new Database(path);
      const secondCards = new CardService(secondDatabase);
      expect(secondCards.listFavorites("owner-1")).toEqual([
        expect.objectContaining({ card_id: "card-persisted" }),
      ]);
      expect(
        secondCards.draw("owner-1", { idempotency_key: "shared-key" }).draw
          .card_id,
      ).toBe("card-persisted");
      expect(
        secondCards.setFavorite("owner-1", {
          card_id: "card-persisted",
          favorite: true,
          idempotency_key: "shared-key",
        }).replayed,
      ).toBe(true);
      secondDatabase.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
