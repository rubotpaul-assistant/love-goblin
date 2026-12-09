import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import {
  Card,
  createCardSchema,
  createDeckSchema,
  Deck,
  DomainError,
  updateDeckSchema,
  updateCardSchema,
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
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  deck_id TEXT NOT NULL,
  question TEXT NOT NULL,
  depth TEXT NOT NULL,
  topics TEXT NOT NULL,
  relationship_contexts TEXT NOT NULL,
  estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  origin TEXT NOT NULL CHECK (origin IN ('custom', 'warmly')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (deck_id) REFERENCES decks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS cards_owner_id_deck_id ON cards(owner_id, deck_id);
`;

type DeckRow = Omit<Deck, "archived"> & { archived: 0 | 1 };
type CardRow = Omit<Card, "active" | "topics" | "relationship_contexts"> & {
  active: 0 | 1;
  topics: string;
  relationship_contexts: string;
};

function deckFromRow(row: DeckRow): Deck {
  return { ...row, archived: row.archived === 1 };
}

function cardFromRow(row: CardRow): Card {
  return {
    ...row,
    active: row.active === 1,
    topics: JSON.parse(row.topics) as string[],
    relationship_contexts: JSON.parse(row.relationship_contexts) as string[],
  };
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

export class CardService {
  public constructor(
    private readonly database: Database.Database,
    private readonly now: () => Date = () => new Date(),
    private readonly makeId: () => string = randomUUID,
  ) {
    database.pragma("foreign_keys = ON");
    database.exec(migration);
  }

  public create(ownerId: string, input: unknown): Card {
    const parsed = createCardSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const deck = this.database
      .prepare(
        "SELECT catalog_origin, archived FROM decks WHERE owner_id = ? AND id = ?",
      )
      .get(ownerId, parsed.data.deck_id) as
      { catalog_origin: string; archived: 0 | 1 } | undefined;
    if (!deck) throw new DomainError("NOT_FOUND", "Deck not found");
    if (deck.catalog_origin !== "custom" || deck.archived === 1)
      throw new DomainError("CONFLICT", "Cards require an active custom deck");
    const timestamp = this.now().toISOString();
    const card: Card = {
      ...parsed.data,
      id: this.makeId(),
      owner_id: ownerId,
      active: true,
      created_at: timestamp,
      updated_at: timestamp,
    };
    this.database
      .prepare(
        `INSERT INTO cards (id, owner_id, deck_id, question, depth, topics, relationship_contexts, estimated_minutes, active, origin, created_at, updated_at)
         VALUES (@id, @owner_id, @deck_id, @question, @depth, @topics, @relationship_contexts, @estimated_minutes, 1, @origin, @created_at, @updated_at)`,
      )
      .run({
        ...card,
        topics: JSON.stringify(card.topics),
        relationship_contexts: JSON.stringify(card.relationship_contexts),
      });
    return card;
  }

  public get(ownerId: string, id: string): Card {
    const row = this.database
      .prepare("SELECT * FROM cards WHERE owner_id = ? AND id = ?")
      .get(ownerId, id) as CardRow | undefined;
    if (!row) throw new DomainError("NOT_FOUND", "Card not found");
    return cardFromRow(row);
  }

  public update(ownerId: string, id: string, patch: unknown): Card {
    const existing = this.get(ownerId, id);
    if (existing.origin !== "custom")
      throw new DomainError("CONFLICT", "Upstream cards are read-only");
    const parsed = updateCardSchema.safeParse(patch);
    if (!parsed.success) throw validationError(parsed.error);
    const next = {
      ...existing,
      ...parsed.data,
      updated_at: this.now().toISOString(),
    };
    this.database
      .prepare(
        `UPDATE cards SET question = @question, depth = @depth, topics = @topics,
         relationship_contexts = @relationship_contexts, estimated_minutes = @estimated_minutes,
         updated_at = @updated_at WHERE owner_id = @owner_id AND id = @id`,
      )
      .run({
        ...next,
        topics: JSON.stringify(next.topics),
        relationship_contexts: JSON.stringify(next.relationship_contexts),
      });
    return next;
  }

  public archive(ownerId: string, id: string): Card {
    const existing = this.get(ownerId, id);
    if (existing.origin !== "custom")
      throw new DomainError("CONFLICT", "Upstream cards are read-only");
    const updatedAt = this.now().toISOString();
    this.database
      .prepare(
        "UPDATE cards SET active = 0, updated_at = ? WHERE owner_id = ? AND id = ?",
      )
      .run(updatedAt, ownerId, id);
    return { ...existing, active: false, updated_at: updatedAt };
  }

  public delete(ownerId: string, id: string): { id: string; deleted: true } {
    const existing = this.get(ownerId, id);
    if (existing.origin !== "custom")
      throw new DomainError("CONFLICT", "Upstream cards are read-only");
    this.database
      .prepare("DELETE FROM cards WHERE owner_id = ? AND id = ?")
      .run(ownerId, id);
    return { id, deleted: true };
  }
}

export function openDatabase(path: string): Database.Database {
  return new Database(path);
}
