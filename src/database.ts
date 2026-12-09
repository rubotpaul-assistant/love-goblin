import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import {
  createDeckSchema,
  Deck,
  DomainError,
  updateDeckSchema,
} from "./domain";

const migration = `
CREATE TABLE IF NOT EXISTS decks (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  catalog_origin TEXT NOT NULL CHECK (catalog_origin IN ('custom', 'warmly')),
  access_scope TEXT NOT NULL CHECK (access_scope IN ('private', 'shared')),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS decks_owner_id_id ON decks(owner_id, id);
`;

type DeckRow = Omit<Deck, "archived"> & { archived: 0 | 1 };

function deckFromRow(row: DeckRow): Deck {
  return { ...row, archived: row.archived === 1 };
}

function validationError(error: {
  issues: { path: PropertyKey[]; message: string }[];
}): DomainError {
  const issue = error.issues[0]!;
  const field = issue.path.length === 0 ? null : String(issue.path[0]);
  return new DomainError("VALIDATION_ERROR", issue.message, field);
}

export class DeckService {
  public constructor(
    private readonly database: Database.Database,
    private readonly now: () => Date = () => new Date(),
    private readonly makeId: () => string = randomUUID,
  ) {
    database.pragma("foreign_keys = ON");
    database.exec(migration);
  }

  public create(ownerId: string, input: unknown): Deck {
    const parsed = createDeckSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const timestamp = this.now().toISOString();
    const deck: Deck = {
      ...parsed.data,
      id: this.makeId(),
      owner_id: ownerId,
      archived: false,
      created_at: timestamp,
      updated_at: timestamp,
    };
    this.database
      .prepare(
        `INSERT INTO decks (id, owner_id, name, description, catalog_origin, access_scope, archived, created_at, updated_at)
        VALUES (@id, @owner_id, @name, @description, @catalog_origin, @access_scope, 0, @created_at, @updated_at)`,
      )
      .run(deck);
    return deck;
  }

  public get(ownerId: string, id: string): Deck {
    const row = this.database
      .prepare("SELECT * FROM decks WHERE owner_id = ? AND id = ?")
      .get(ownerId, id) as DeckRow | undefined;
    if (!row) throw new DomainError("NOT_FOUND", "Deck not found");
    return deckFromRow(row);
  }

  public update(ownerId: string, id: string, patch: unknown): Deck {
    const existing = this.get(ownerId, id);
    if (existing.catalog_origin !== "custom")
      throw new DomainError("CONFLICT", "Upstream decks are read-only");
    const parsed = updateDeckSchema.safeParse(patch);
    if (!parsed.success) throw validationError(parsed.error);
    const next: Deck = {
      ...existing,
      ...parsed.data,
      updated_at: this.now().toISOString(),
    };
    this.database
      .prepare(
        "UPDATE decks SET name = @name, description = @description, access_scope = @access_scope, updated_at = @updated_at WHERE owner_id = @owner_id AND id = @id",
      )
      .run(next);
    return next;
  }

  public archive(ownerId: string, id: string): Deck {
    const existing = this.get(ownerId, id);
    if (existing.catalog_origin !== "custom")
      throw new DomainError("CONFLICT", "Upstream decks are read-only");
    const updatedAt = this.now().toISOString();
    this.database
      .prepare(
        "UPDATE decks SET archived = 1, updated_at = ? WHERE owner_id = ? AND id = ?",
      )
      .run(updatedAt, ownerId, id);
    return { ...existing, archived: true, updated_at: updatedAt };
  }

  public delete(ownerId: string, id: string): { id: string; deleted: true } {
    const existing = this.get(ownerId, id);
    if (existing.catalog_origin !== "custom")
      throw new DomainError("CONFLICT", "Upstream decks are read-only");
    this.database
      .prepare("DELETE FROM decks WHERE owner_id = ? AND id = ?")
      .run(ownerId, id);
    return { id, deleted: true };
  }
}

export function openDatabase(path: string): Database.Database {
  return new Database(path);
}
