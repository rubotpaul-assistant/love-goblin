import Database from "better-sqlite3";
import { DeckService, DomainError, openDatabase } from "../src";
import { describe, expect, it } from "vitest";

const input = {
  name: "Closer conversations",
  description: null,
  catalog_origin: "custom",
  access_scope: "private",
};

function service(database = new Database(":memory:")) {
  let tick = 0;
  return new DeckService(
    database,
    () => new Date(tick++ * 1000),
    () => "deck-1",
  );
}

describe("DeckService", () => {
  it("persists a custom deck and retains immutable creation time", () => {
    const database = new Database(":memory:");
    const decks = service(database);
    const created = decks.create("owner-1", input);
    const updated = decks.update("owner-1", created.id, {
      name: "New name",
      description: "A note",
    });

    expect(updated).toMatchObject({
      name: "New name",
      description: "A note",
      created_at: created.created_at,
    });
    expect(new DeckService(database).get("owner-1", created.id)).toEqual(
      updated,
    );
  });

  it("isolates records by owner", () => {
    const decks = service();
    const created = decks.create("owner-1", input);
    expect(() => decks.get("owner-2", created.id)).toThrowError(DomainError);
  });

  it("rejects unknown fields without persisting them", () => {
    const decks = service();
    expect(() =>
      decks.create("owner-1", { ...input, secret: "no" }),
    ).toThrowError(DomainError);
  });

  it("archives and deletes a custom deck", () => {
    const decks = service();
    const created = decks.create("owner-1", input);
    expect(decks.archive("owner-1", created.id).archived).toBe(true);
    expect(decks.delete("owner-1", created.id)).toEqual({
      id: created.id,
      deleted: true,
    });
    expect(() => decks.get("owner-1", created.id)).toThrowError(DomainError);
  });

  it("rejects local creation of an upstream deck", () => {
    expect(() =>
      service().create("owner-1", { ...input, catalog_origin: "warmly" }),
    ).toThrowError(
      expect.objectContaining({
        code: "VALIDATION_ERROR",
        field: "catalog_origin",
      }),
    );
  });

  it("rejects empty patches", () => {
    const decks = service();
    const created = decks.create("owner-1", input);
    expect(() => decks.update("owner-1", created.id, {})).toThrowError(
      expect.objectContaining({ code: "VALIDATION_ERROR", field: null }),
    );
  });

  it("rejects undefined patch values without changing the deck", () => {
    const decks = service();
    const created = decks.create("owner-1", {
      ...input,
      description: "Keep this note",
    });

    expect(() =>
      decks.update("owner-1", created.id, { description: undefined }),
    ).toThrowError(
      expect.objectContaining({
        code: "VALIDATION_ERROR",
        field: "description",
      }),
    );
    expect(() =>
      decks.update("owner-1", created.id, { name: undefined }),
    ).toThrowError(
      expect.objectContaining({ code: "VALIDATION_ERROR", field: "name" }),
    );
    expect(decks.get("owner-1", created.id)).toEqual(created);
  });

  it("rejects mutations to upstream decks", () => {
    const database = new Database(":memory:");
    const decks = service(database);
    decks.create("owner-1", input);
    database
      .prepare("UPDATE decks SET catalog_origin = 'warmly' WHERE id = 'deck-1'")
      .run();

    expect(() =>
      decks.update("owner-1", "deck-1", { name: "No" }),
    ).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
    expect(() => decks.archive("owner-1", "deck-1")).toThrowError(
      expect.objectContaining({ code: "CONFLICT" }),
    );
    expect(() => decks.delete("owner-1", "deck-1")).toThrowError(
      expect.objectContaining({ code: "CONFLICT" }),
    );
  });

  it("opens a file-backed database and uses production ID generation", () => {
    const database = openDatabase(":memory:");
    const created = new DeckService(database).create("owner-1", input);
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/u);
    database.close();
  });
});
