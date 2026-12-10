import Database from "better-sqlite3";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ConversationSessionService,
  DeckService,
  OwnerDataService,
  SavedMemoryService,
} from "../src/database";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("OwnerDataService", () => {
  it("exports all owner JSON records to a private local artifact", () => {
    const database = new Database(":memory:");
    const directory = mkdtempSync(join(tmpdir(), "love-export-"));
    directories.push(directory);
    const ids = ["deck-1", "deck-2"];
    const decks = new DeckService(
      database,
      () => new Date("2026-12-10T14:50:00Z"),
      () => ids.shift()!,
    );
    decks.create("owner-1", {
      name: "Us",
      description: null,
      catalog_origin: "custom",
      access_scope: "private",
    });
    decks.create("owner-2", {
      name: "Other",
      description: null,
      catalog_origin: "custom",
      access_scope: "private",
    });

    const service = new OwnerDataService(
      database,
      directory,
      () => new Date("2026-12-10T14:51:00Z"),
    );
    const result = service.export("owner-1", { format: "json" });
    const secondResult = service.export("owner-2", { format: "json" });
    const artifact = JSON.parse(readFileSync(result.artifact_path, "utf8")) as {
      schema_version: number;
      records: { decks: Array<{ owner_id: string; id: string }> };
    };
    expect(result).toMatchObject({
      format: "json",
      created_at: "2026-12-10T14:51:00.000Z",
    });
    expect(artifact.schema_version).toBe(1);
    expect(artifact.records.decks).toEqual([
      expect.objectContaining({ owner_id: "owner-1", id: "deck-1" }),
    ]);
    expect(secondResult.artifact_path).not.toBe(result.artifact_path);
    expect(
      JSON.parse(readFileSync(secondResult.artifact_path, "utf8")),
    ).toMatchObject({
      records: {
        decks: [expect.objectContaining({ owner_id: "owner-2", id: "deck-2" })],
      },
    });
  });

  it("exports one private CSV file per entity with stable relationships", () => {
    const database = new Database(":memory:");
    const directory = mkdtempSync(join(tmpdir(), "love-csv-export-"));
    directories.push(directory);
    const decks = new DeckService(database, undefined, () => "deck-1");
    decks.create("owner-1", {
      name: 'Us, "Together"',
      description: "line one\nline two",
      catalog_origin: "custom",
      access_scope: "private",
    });
    const service = new OwnerDataService(
      database,
      directory,
      () => new Date("2026-12-10T14:51:00Z"),
    );

    const result = service.export("owner-1", { format: "csv" });

    expect(result).toMatchObject({
      format: "csv",
      created_at: "2026-12-10T14:51:00.000Z",
    });
    expect(statSync(result.artifact_path).mode & 0o777).toBe(0o700);
    expect(readdirSync(result.artifact_path).sort()).toEqual(
      [
        "card_draws.csv",
        "cards.csv",
        "conversation_sessions.csv",
        "decks.csv",
        "favorites.csv",
        "invitation_schedules.csv",
        "invitations.csv",
        "saved_memories.csv",
        "session_cards.csv",
      ].sort(),
    );
    const decksCsvPath = join(result.artifact_path, "decks.csv");
    expect(statSync(decksCsvPath).mode & 0o777).toBe(0o600);
    expect(readFileSync(decksCsvPath, "utf8")).toContain(
      'deck-1,owner-1,"Us, ""Together""","line one\nline two"',
    );
    expect(readFileSync(join(result.artifact_path, "cards.csv"), "utf8")).toBe(
      "id,owner_id,deck_id,question,depth,topics,relationship_contexts,estimated_minutes,active,origin,created_at,updated_at\n",
    );
  });

  it("requires exact confirmation and deletes only the owner's mutable data", () => {
    const database = new Database(":memory:");
    const directory = mkdtempSync(join(tmpdir(), "love-delete-"));
    directories.push(directory);
    const decks = new DeckService(database, undefined, () => "custom-deck");
    decks.create("owner-1", {
      name: "Private",
      description: null,
      catalog_origin: "custom",
      access_scope: "private",
    });
    database
      .prepare(
        `INSERT INTO decks VALUES (?, ?, ?, ?, 'warmly', 'shared', 0, ?, ?)`,
      )
      .run(
        "warmly-deck",
        "owner-1",
        "Warmly",
        null,
        "2026-01-01T00:00:00Z",
        "2026-01-01T00:00:00Z",
      );
    const sessions = new ConversationSessionService(
      database,
      undefined,
      () => "session-1",
    );
    const session = sessions.create("owner-1", {
      effective_at: "2026-12-10T14:00:00Z",
      timezone: "UTC",
      participant_labels: [],
      private_reflection: "private",
    });
    new SavedMemoryService(database, undefined, () => "memory-1").create(
      "owner-1",
      {
        idempotency_key: "memory-create",
        session_id: session.id,
        subject_label: null,
        supplied_by_label: null,
        content: "secret",
        sensitivity: "private",
        consent_note: null,
        confirmed: true,
      },
    );
    const service = new OwnerDataService(
      database,
      directory,
      () => new Date("2026-12-10T14:52:00Z"),
    );
    expect(() =>
      service.deleteAll("owner-1", { confirmation: "no" } as never),
    ).toThrow(/Invalid input/);
    expect(
      service.deleteAll("owner-1", {
        confirmation: "DELETE_ALL_USER_DATA",
        idempotency_key: "delete-1",
      }),
    ).toEqual({
      deleted: true,
      owner_id: "owner-1",
      deleted_at: "2026-12-10T14:52:00.000Z",
    });
    expect(database.prepare("SELECT id FROM decks ORDER BY id").all()).toEqual([
      { id: "warmly-deck" },
    ]);
    expect(
      database.prepare("SELECT id FROM conversation_sessions").all(),
    ).toEqual([]);
    expect(database.prepare("SELECT id FROM saved_memories").all()).toEqual([]);
  });

  it("replays one deletion receipt across retries, connections, and restart", () => {
    const directory = mkdtempSync(join(tmpdir(), "love-delete-retry-"));
    directories.push(directory);
    const databasePath = join(directory, "love.db");
    const first = new Database(databasePath);
    const second = new Database(databasePath);
    const decks = new DeckService(first, undefined, () => "private-deck");
    decks.create("owner-1", {
      name: "Private",
      description: null,
      catalog_origin: "custom",
      access_scope: "private",
    });
    const firstService = new OwnerDataService(
      first,
      directory,
      () => new Date("2026-12-10T15:10:00Z"),
    );
    const secondService = new OwnerDataService(
      second,
      directory,
      () => new Date("2026-12-10T15:11:00Z"),
    );

    const receipt = firstService.deleteAll("owner-1", {
      confirmation: "DELETE_ALL_USER_DATA",
      idempotency_key: "delete-1",
    });
    expect(
      secondService.deleteAll("owner-1", {
        confirmation: "DELETE_ALL_USER_DATA",
        idempotency_key: "delete-1",
      }),
    ).toEqual(receipt);
    first.close();
    second.close();

    const reopened = new Database(databasePath);
    const reopenedService = new OwnerDataService(
      reopened,
      directory,
      () => new Date("2026-12-10T15:12:00Z"),
    );
    expect(
      reopenedService.deleteAll("owner-1", {
        confirmation: "DELETE_ALL_USER_DATA",
        idempotency_key: "delete-1",
      }),
    ).toEqual(receipt);
    expect(reopened.prepare("SELECT id FROM decks").all()).toEqual([]);
    new DeckService(reopened, undefined, () => "new-private-deck").create(
      "owner-1",
      {
        name: "New private data",
        description: null,
        catalog_origin: "custom",
        access_scope: "private",
      },
    );
    expect(
      reopenedService.deleteAll("owner-1", {
        confirmation: "DELETE_ALL_USER_DATA",
        idempotency_key: "delete-2",
      }),
    ).toEqual({
      deleted: true,
      owner_id: "owner-1",
      deleted_at: "2026-12-10T15:12:00.000Z",
    });
    expect(reopened.prepare("SELECT id FROM decks").all()).toEqual([]);
    reopened.close();
  });
});
