import Database from "better-sqlite3";
import { CardService, DeckService, DomainError } from "../src";
import { describe, expect, it } from "vitest";

const deckInput = {
  name: "Closer conversations",
  description: null,
  catalog_origin: "custom" as const,
  access_scope: "private" as const,
};

const cardInput = {
  deck_id: "deck-1",
  question: "What helped you feel seen today?",
  depth: "user-supplied-depth",
  topics: ["connection"],
  relationship_contexts: ["partners"],
  estimated_minutes: 5,
  origin: "custom" as const,
};

function services() {
  const database = new Database(":memory:");
  const decks = new DeckService(
    database,
    () => new Date(0),
    () => "deck-1",
  );
  const cards = new CardService(
    database,
    () => new Date(1000),
    () => "card-1",
  );
  return { database, decks, cards };
}

describe("CardService", () => {
  it("creates, persists, updates, archives, and deletes a custom card", () => {
    const { database, decks, cards } = services();
    decks.create("owner-1", deckInput);
    const created = cards.create("owner-1", cardInput);
    expect(new CardService(database).get("owner-1", created.id)).toEqual(
      created,
    );
    expect(
      cards.update("owner-1", created.id, { estimated_minutes: 8 }),
    ).toMatchObject({
      estimated_minutes: 8,
      created_at: created.created_at,
    });
    expect(cards.archive("owner-1", created.id).active).toBe(false);
    expect(cards.delete("owner-1", created.id)).toEqual({
      id: "card-1",
      deleted: true,
    });
    expect(() => cards.get("owner-1", created.id)).toThrowError(DomainError);
  });

  it("requires an owner-accessible active custom deck", () => {
    const { decks, cards } = services();
    decks.create("owner-1", deckInput);
    expect(() => cards.create("owner-2", cardInput)).toThrowError(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );
    decks.archive("owner-1", "deck-1");
    expect(() => cards.create("owner-1", cardInput)).toThrowError(
      expect.objectContaining({ code: "CONFLICT" }),
    );
  });

  it("requires complete filter metadata and rejects undefined patches", () => {
    const { decks, cards } = services();
    decks.create("owner-1", deckInput);
    expect(() =>
      cards.create("owner-1", { ...cardInput, topics: [] }),
    ).toThrowError(
      expect.objectContaining({ code: "VALIDATION_ERROR", field: "topics" }),
    );
    const created = cards.create("owner-1", cardInput);
    expect(() =>
      cards.update("owner-1", created.id, { depth: undefined }),
    ).toThrowError(
      expect.objectContaining({ code: "VALIDATION_ERROR", field: "depth" }),
    );
    expect(cards.get("owner-1", created.id)).toEqual(created);
  });

  it("cascades cards when their owning custom deck is deleted", () => {
    const { decks, cards } = services();
    decks.create("owner-1", deckInput);
    cards.create("owner-1", cardInput);
    decks.delete("owner-1", "deck-1");
    expect(() => cards.get("owner-1", "card-1")).toThrowError(DomainError);
  });

  it("rejects mutation of upstream cards", () => {
    const { database, decks, cards } = services();
    decks.create("owner-1", deckInput);
    cards.create("owner-1", cardInput);
    database
      .prepare("UPDATE cards SET origin = 'warmly' WHERE id = 'card-1'")
      .run();
    expect(() =>
      cards.update("owner-1", "card-1", { question: "No" }),
    ).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
    expect(() => cards.archive("owner-1", "card-1")).toThrowError(
      expect.objectContaining({ code: "CONFLICT" }),
    );
    expect(() => cards.delete("owner-1", "card-1")).toThrowError(
      expect.objectContaining({ code: "CONFLICT" }),
    );
  });
});
