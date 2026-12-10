import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  Card,
  CardDraw,
  cardListQuerySchema,
  CardListQuery,
  createCardSchema,
  createDeckSchema,
  deckListQuerySchema,
  DeckListQuery,
  Deck,
  DomainError,
  drawCardSchema,
  DrawCardInput,
  Favorite,
  favoriteCardSchema,
  FavoriteCardInput,
  skipCardSchema,
  SkipCardInput,
  updateDeckSchema,
  updateCardSchema,
  ConversationSession,
  createSessionSchema,
  updateSessionSchema,
  sessionListQuerySchema,
  SessionListQuery,
  addSessionCardSchema,
  AddSessionCardInput,
  SessionCard,
  SharedSessionMaterials,
  SavedMemory,
  listMemoriesSchema,
  saveMemorySchema,
  updateMemorySchema,
  deleteMemorySchema,
  createInvitationScheduleSchema,
  updateInvitationScheduleSchema,
  deleteInvitationScheduleSchema,
  invitationScheduleListQuerySchema,
  InvitationScheduleListQuery,
  InvitationSchedule,
  Invitation,
  invitationListQuerySchema,
  InvitationListQuery,
  ExportArtifact,
  ExportDataInput,
  exportDataSchema,
  DeleteAllDataInput,
  DeleteAllDataReceipt,
  deleteAllDataSchema,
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
CREATE TABLE IF NOT EXISTS card_draws (
  draw_order INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  card_snapshot TEXT NOT NULL,
  drawn_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('drawn', 'skipped', 'used')),
  session_id TEXT,
  exhaustion_explanation TEXT,
  idempotency_key TEXT NOT NULL,
  request_payload TEXT NOT NULL,
  UNIQUE (owner_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS card_draws_owner_history
  ON card_draws(owner_id, draw_order DESC);
CREATE TABLE IF NOT EXISTS favorites (
  owner_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, card_id),
  FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS operation_receipts (
  owner_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_payload TEXT NOT NULL,
  PRIMARY KEY (owner_id, operation, idempotency_key)
);
CREATE TABLE IF NOT EXISTS companion_creation_receipts (
  owner_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_payload TEXT NOT NULL,
  response_payload TEXT NOT NULL,
  PRIMARY KEY (owner_id, operation, idempotency_key)
);
CREATE TABLE IF NOT EXISTS conversation_sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  effective_at TEXT NOT NULL,
  timezone TEXT NOT NULL,
  participant_labels TEXT NOT NULL,
  private_reflection TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'completed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_owner_status
  ON conversation_sessions(owner_id, status, created_at, id);
CREATE TABLE IF NOT EXISTS session_cards (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  draw_id TEXT,
  card_snapshot TEXT NOT NULL,
  added_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_payload TEXT NOT NULL,
  UNIQUE (owner_id, idempotency_key),
  UNIQUE (owner_id, draw_id),
  FOREIGN KEY (session_id) REFERENCES conversation_sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS session_cards_session
  ON session_cards(owner_id, session_id, added_at, id);
CREATE TABLE IF NOT EXISTS session_draw_receipts (
  owner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_payload TEXT NOT NULL,
  response_payload TEXT NOT NULL,
  PRIMARY KEY (owner_id, session_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS saved_memories (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  session_id TEXT,
  subject_label TEXT,
  supplied_by_label TEXT,
  content TEXT NOT NULL,
  sensitivity TEXT NOT NULL CHECK (sensitivity IN ('private', 'sensitive')),
  consent_note TEXT,
  confirmed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES conversation_sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS memories_owner_id_id ON saved_memories(owner_id, id);
CREATE TABLE IF NOT EXISTS memory_receipts (
  owner_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  memory_id TEXT,
  request_hash TEXT NOT NULL,
  response_payload TEXT NOT NULL,
  PRIMARY KEY (owner_id, operation, idempotency_key),
  FOREIGN KEY (memory_id) REFERENCES saved_memories(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS invitation_schedules (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  days_of_week TEXT NOT NULL,
  local_time TEXT NOT NULL,
  timezone TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  quiet_hours TEXT,
  enabled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invitation_schedules_owner
  ON invitation_schedules(owner_id, created_at, id);
CREATE TABLE IF NOT EXISTS invitation_schedule_receipts (
  owner_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  schedule_id TEXT,
  request_hash TEXT NOT NULL,
  response_payload TEXT NOT NULL,
  PRIMARY KEY (owner_id, operation, idempotency_key)
);
CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  schedule_id TEXT NOT NULL,
  local_date TEXT NOT NULL,
  scheduled_local_time TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (schedule_id, local_date, scheduled_local_time),
  FOREIGN KEY (schedule_id) REFERENCES invitation_schedules(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS invitations_owner_created
  ON invitations(owner_id, created_at, id);
CREATE TABLE IF NOT EXISTS invitation_worker_state (
  owner_id TEXT PRIMARY KEY,
  last_evaluated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS owner_deletion_receipts (
  owner_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  deleted_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, idempotency_key)
);
`;

type DeckRow = Omit<Deck, "archived"> & { archived: 0 | 1 };
type CardRow = Omit<Card, "active" | "topics" | "relationship_contexts"> & {
  active: 0 | 1;
  topics: string;
  relationship_contexts: string;
};
type CardDrawRow = Omit<CardDraw, "card_snapshot"> & {
  draw_order: number;
  card_snapshot: string;
  exhaustion_explanation: string | null;
  idempotency_key: string;
  request_payload: string;
};
type SessionRow = Omit<ConversationSession, "participant_labels"> & {
  participant_labels: string;
};
type SessionCardRow = Omit<SessionCard, "card_snapshot"> & {
  card_snapshot: string;
  idempotency_key: string;
  request_payload: string;
};
type InvitationScheduleRow = Omit<
  InvitationSchedule,
  "days_of_week" | "quiet_hours" | "enabled"
> & {
  days_of_week: string;
  quiet_hours: string | null;
  enabled: 0 | 1;
};

function invitationScheduleFromRow(
  row: InvitationScheduleRow,
): InvitationSchedule {
  return {
    ...row,
    days_of_week: JSON.parse(row.days_of_week) as number[],
    quiet_hours: row.quiet_hours
      ? (JSON.parse(row.quiet_hours) as { start: string; end: string })
      : null,
    enabled: row.enabled === 1,
  };
}

function sessionCardFromRow(row: SessionCardRow): SessionCard {
  return {
    id: row.id,
    owner_id: row.owner_id,
    session_id: row.session_id,
    card_id: row.card_id,
    draw_id: row.draw_id,
    card_snapshot: JSON.parse(row.card_snapshot) as Card,
    added_at: row.added_at,
  };
}

function sessionFromRow(row: SessionRow): ConversationSession {
  return {
    ...row,
    participant_labels: JSON.parse(row.participant_labels) as string[],
  };
}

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

function drawFromRow(row: CardDrawRow): CardDraw {
  return {
    id: row.id,
    owner_id: row.owner_id,
    card_id: row.card_id,
    card_snapshot: JSON.parse(row.card_snapshot) as Card,
    drawn_at: row.drawn_at,
    status: row.status,
    session_id: row.session_id,
  };
}

function validationError(error: {
  issues: { path: PropertyKey[]; message: string }[];
}): DomainError {
  const issue = error.issues[0]!;
  const field = issue.path.length === 0 ? null : String(issue.path[0]);
  return new DomainError("VALIDATION_ERROR", issue.message, field);
}

interface CardCursor {
  created_at: string;
  id: string;
}

function encodeCursor(card: { created_at: string; id: string }): string {
  return Buffer.from(
    JSON.stringify({ created_at: card.created_at, id: card.id }),
  ).toString("base64url");
}

function decodeCursor(value: string): CardCursor {
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (
      typeof decoded !== "object" ||
      decoded === null ||
      Object.keys(decoded).length !== 2 ||
      !("created_at" in decoded) ||
      !("id" in decoded) ||
      typeof decoded.created_at !== "string" ||
      typeof decoded.id !== "string" ||
      decoded.created_at.length === 0 ||
      decoded.id.length === 0
    ) {
      throw new Error("Invalid cursor payload");
    }
    return { created_at: decoded.created_at, id: decoded.id };
  } catch {
    throw new DomainError("VALIDATION_ERROR", "Cursor is malformed", "cursor");
  }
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

  public list(
    ownerId: string,
    input: DeckListQuery,
  ): { items: Deck[]; next_cursor: string | null } {
    const parsed = deckListQuerySchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    if (parsed.data.catalog_origin === "warmly")
      throw new DomainError(
        "INTEGRATION_UNAVAILABLE",
        "Warmly catalog access is unavailable; configure the authoritative Warmly integration and retry",
        "catalog_origin",
      );
    const cursor = parsed.data.cursor
      ? decodeCursor(parsed.data.cursor)
      : undefined;
    const rows = this.database
      .prepare(
        `SELECT * FROM decks
         WHERE owner_id = ? AND catalog_origin = 'custom' AND archived = 0
         ORDER BY created_at ASC, id ASC`,
      )
      .all(ownerId) as DeckRow[];
    const available = rows
      .map(deckFromRow)
      .filter(
        (deck) =>
          !cursor ||
          deck.created_at > cursor.created_at ||
          (deck.created_at === cursor.created_at && deck.id > cursor.id),
      );
    const items = available.slice(0, parsed.data.limit);
    return {
      items,
      next_cursor:
        available.length > parsed.data.limit
          ? encodeCursor(items[items.length - 1]!)
          : null,
    };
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
    private readonly random: () => number = Math.random,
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

  public list(
    ownerId: string,
    input: CardListQuery,
  ): { items: Card[]; next_cursor: string | null } {
    const parsed = cardListQuerySchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const cursor = parsed.data.cursor
      ? decodeCursor(parsed.data.cursor)
      : undefined;
    const rows = this.database
      .prepare(
        `SELECT cards.* FROM cards
         INNER JOIN decks ON decks.id = cards.deck_id AND decks.owner_id = cards.owner_id
         WHERE cards.owner_id = ? AND cards.active = 1 AND decks.archived = 0
         ORDER BY cards.created_at ASC, cards.id ASC`,
      )
      .all(ownerId) as CardRow[];
    const filtered = rows.map(cardFromRow).filter((card) => {
      const query = parsed.data;
      if (query.deck_id && card.deck_id !== query.deck_id) return false;
      if (query.depth && card.depth !== query.depth) return false;
      if (
        query.relationship_context &&
        !card.relationship_contexts.includes(query.relationship_context)
      )
        return false;
      if (
        query.max_estimated_minutes !== undefined &&
        card.estimated_minutes > query.max_estimated_minutes
      )
        return false;
      if (!query.include_topics.every((topic) => card.topics.includes(topic)))
        return false;
      if (query.exclude_topics.some((topic) => card.topics.includes(topic)))
        return false;
      if (!cursor) return true;
      return (
        card.created_at > cursor.created_at ||
        (card.created_at === cursor.created_at && card.id > cursor.id)
      );
    });
    const items = filtered.slice(0, parsed.data.limit);
    return {
      items,
      next_cursor:
        filtered.length > parsed.data.limit
          ? encodeCursor(items[items.length - 1]!)
          : null,
    };
  }

  public draw(
    ownerId: string,
    input: DrawCardInput,
  ): { draw: CardDraw; exhaustion_explanation: string | null } {
    const parsed = drawCardSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const transaction = this.database.transaction(() => {
      const requestPayload = JSON.stringify(parsed.data);
      const replay = this.database
        .prepare(
          "SELECT * FROM card_draws WHERE owner_id = ? AND idempotency_key = ?",
        )
        .get(ownerId, parsed.data.idempotency_key) as CardDrawRow | undefined;
      if (replay) {
        if (replay.request_payload !== requestPayload)
          throw new DomainError(
            "CONFLICT",
            "Idempotency key was already used with different draw filters",
            "idempotency_key",
          );
        return {
          draw: drawFromRow(replay),
          exhaustion_explanation: replay.exhaustion_explanation,
        };
      }

      const eligible: Card[] = [];
      let cursor: string | undefined;
      do {
        const page = this.list(ownerId, {
          deck_id: parsed.data.deck_id,
          relationship_context: parsed.data.relationship_context,
          depth: parsed.data.depth,
          max_estimated_minutes: parsed.data.max_estimated_minutes,
          include_topics: parsed.data.include_topics,
          exclude_topics: parsed.data.exclude_topics,
          limit: 100,
          cursor,
        });
        eligible.push(...page.items);
        cursor = page.next_cursor ?? undefined;
      } while (cursor);
      if (eligible.length === 0)
        throw new DomainError(
          "NO_MATCH",
          "No card matches every selected filter",
        );

      const history = this.database
        .prepare(
          `SELECT card_id, draw_order FROM card_draws
         WHERE owner_id = ? ORDER BY draw_order DESC`,
        )
        .all(ownerId) as { card_id: string; draw_order: number }[];
      const recent = new Set(history.slice(0, 10).map((row) => row.card_id));
      const notRecent = eligible.filter((card) => !recent.has(card.id));
      let selected =
        notRecent.length > 0
          ? notRecent[Math.floor(this.random() * notRecent.length)]
          : undefined;
      let exhaustionExplanation: string | null = null;
      if (!selected) {
        const lastDrawn = new Map<string, number>();
        history.forEach((row, index) => {
          if (!lastDrawn.has(row.card_id)) lastDrawn.set(row.card_id, index);
        });
        selected = [...eligible].sort(
          (left, right) =>
            (lastDrawn.get(right.id) ?? Number.MAX_SAFE_INTEGER) -
              (lastDrawn.get(left.id) ?? Number.MAX_SAFE_INTEGER) ||
            left.id.localeCompare(right.id),
        )[0]!;
        exhaustionExplanation =
          "Every eligible card appeared in recent draws; returning the least recently drawn card.";
      }

      const draw: CardDraw = {
        id: this.makeId(),
        owner_id: ownerId,
        card_id: selected.id,
        card_snapshot: selected,
        drawn_at: this.now().toISOString(),
        status: "drawn",
        session_id: null,
      };
      this.database
        .prepare(
          `INSERT INTO card_draws
         (id, owner_id, card_id, card_snapshot, drawn_at, status, session_id, exhaustion_explanation, idempotency_key, request_payload)
         VALUES (@id, @owner_id, @card_id, @card_snapshot, @drawn_at, @status, @session_id, @exhaustion_explanation, @idempotency_key, @request_payload)`,
        )
        .run({
          ...draw,
          card_snapshot: JSON.stringify(draw.card_snapshot),
          exhaustion_explanation: exhaustionExplanation,
          idempotency_key: parsed.data.idempotency_key,
          request_payload: requestPayload,
        });
      return { draw, exhaustion_explanation: exhaustionExplanation };
    });
    return transaction.immediate();
  }

  public getDraw(ownerId: string, id: string): CardDraw {
    const row = this.database
      .prepare("SELECT * FROM card_draws WHERE owner_id = ? AND id = ?")
      .get(ownerId, id) as CardDrawRow | undefined;
    if (!row) throw new DomainError("NOT_FOUND", "Card draw not found");
    return drawFromRow(row);
  }

  public skip(ownerId: string, input: SkipCardInput): CardDraw {
    const parsed = skipCardSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const payload = JSON.stringify({ draw_id: parsed.data.draw_id });
    const transaction = this.database.transaction(() => {
      const receipt = this.database
        .prepare(
          `SELECT request_payload FROM operation_receipts
           WHERE owner_id = ? AND operation = 'skip_card' AND idempotency_key = ?`,
        )
        .get(ownerId, parsed.data.idempotency_key) as
        { request_payload: string } | undefined;
      if (receipt) {
        if (receipt.request_payload !== payload)
          throw new DomainError(
            "CONFLICT",
            "Idempotency key was already used for a different draw",
            "idempotency_key",
          );
        return this.getDraw(ownerId, parsed.data.draw_id);
      }
      const draw = this.getDraw(ownerId, parsed.data.draw_id);
      if (draw.status !== "drawn")
        throw new DomainError(
          "CONFLICT",
          "Only an unhandled draw can be skipped",
        );
      this.database
        .prepare(
          "UPDATE card_draws SET status = 'skipped' WHERE owner_id = ? AND id = ?",
        )
        .run(ownerId, draw.id);
      this.database
        .prepare(
          `INSERT INTO operation_receipts
           (owner_id, operation, idempotency_key, request_payload)
           VALUES (?, 'skip_card', ?, ?)`,
        )
        .run(ownerId, parsed.data.idempotency_key, payload);
      return { ...draw, status: "skipped" as const };
    });
    return transaction.immediate();
  }

  public setFavorite(
    ownerId: string,
    input: FavoriteCardInput,
  ): { card_id: string; favorite: boolean; replayed: boolean } {
    const parsed = favoriteCardSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const payload = JSON.stringify({
      card_id: parsed.data.card_id,
      favorite: parsed.data.favorite,
    });
    const transaction = this.database.transaction(() => {
      const receipt = this.database
        .prepare(
          `SELECT request_payload FROM operation_receipts
           WHERE owner_id = ? AND operation = 'favorite_card' AND idempotency_key = ?`,
        )
        .get(ownerId, parsed.data.idempotency_key) as
        { request_payload: string } | undefined;
      if (receipt) {
        if (receipt.request_payload !== payload)
          throw new DomainError(
            "CONFLICT",
            "Idempotency key was already used with a different favorite request",
            "idempotency_key",
          );
        return {
          card_id: parsed.data.card_id,
          favorite: parsed.data.favorite,
          replayed: true,
        };
      }
      this.get(ownerId, parsed.data.card_id);
      const timestamp = this.now().toISOString();
      if (parsed.data.favorite) {
        this.database
          .prepare(
            `INSERT INTO favorites (owner_id, card_id, created_at, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(owner_id, card_id) DO UPDATE SET updated_at = excluded.updated_at`,
          )
          .run(ownerId, parsed.data.card_id, timestamp, timestamp);
      } else {
        this.database
          .prepare("DELETE FROM favorites WHERE owner_id = ? AND card_id = ?")
          .run(ownerId, parsed.data.card_id);
      }
      this.database
        .prepare(
          `INSERT INTO operation_receipts
           (owner_id, operation, idempotency_key, request_payload)
           VALUES (?, 'favorite_card', ?, ?)`,
        )
        .run(ownerId, parsed.data.idempotency_key, payload);
      return {
        card_id: parsed.data.card_id,
        favorite: parsed.data.favorite,
        replayed: false,
      };
    });
    return transaction.immediate();
  }

  public listFavorites(ownerId: string): Favorite[] {
    return this.database
      .prepare(
        `SELECT favorites.* FROM favorites
         INNER JOIN cards ON cards.id = favorites.card_id
         INNER JOIN decks ON decks.id = cards.deck_id
         WHERE favorites.owner_id = ? AND cards.owner_id = ? AND decks.owner_id = ?
         ORDER BY favorites.created_at ASC, favorites.card_id ASC`,
      )
      .all(ownerId, ownerId, ownerId) as Favorite[];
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

export class ConversationSessionService {
  public constructor(
    private readonly database: Database.Database,
    private readonly now: () => Date = () => new Date(),
    private readonly makeId: () => string = randomUUID,
    private readonly random: () => number = Math.random,
  ) {
    database.pragma("foreign_keys = ON");
    database.exec(migration);
    const receiptColumns = database
      .prepare("PRAGMA table_info(session_draw_receipts)")
      .all() as { name: string }[];
    if (!receiptColumns.some((column) => column.name === "request_payload"))
      database.exec(
        "ALTER TABLE session_draw_receipts ADD COLUMN request_payload TEXT",
      );
  }

  public create(ownerId: string, input: unknown): ConversationSession {
    const parsed = createSessionSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const timestamp = this.now().toISOString();
    const session: ConversationSession = {
      ...parsed.data,
      id: this.makeId(),
      owner_id: ownerId,
      status: "active",
      created_at: timestamp,
      updated_at: timestamp,
    };
    this.database
      .prepare(
        `INSERT INTO conversation_sessions
       (id, owner_id, effective_at, timezone, participant_labels, private_reflection, status, created_at, updated_at)
       VALUES (@id, @owner_id, @effective_at, @timezone, @participant_labels, @private_reflection, @status, @created_at, @updated_at)`,
      )
      .run({
        ...session,
        participant_labels: JSON.stringify(session.participant_labels),
      });
    return session;
  }

  public get(ownerId: string, id: string): ConversationSession {
    const row = this.database
      .prepare(
        "SELECT * FROM conversation_sessions WHERE owner_id = ? AND id = ?",
      )
      .get(ownerId, id) as SessionRow | undefined;
    if (!row)
      throw new DomainError("NOT_FOUND", "Conversation session not found");
    return sessionFromRow(row);
  }

  public currentDraw(ownerId: string, id: string): CardDraw | null {
    this.get(ownerId, id);
    const row = this.database
      .prepare(
        `SELECT * FROM card_draws
         WHERE owner_id = ? AND session_id = ? AND status = 'drawn'
         ORDER BY draw_order DESC LIMIT 1`,
      )
      .get(ownerId, id) as CardDrawRow | undefined;
    return row ? drawFromRow(row) : null;
  }

  public draw(
    ownerId: string,
    id: string,
    input: DrawCardInput,
  ): { draw: CardDraw; exhaustion_explanation: string | null } {
    const parsed = drawCardSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const requestPayload = JSON.stringify(parsed.data);
    const transaction = this.database.transaction(() => {
      const session = this.get(ownerId, id);
      if (session.status === "completed")
        throw new DomainError(
          "CONFLICT",
          "Completed sessions cannot draw cards",
        );
      const receipt = this.database
        .prepare(
          `SELECT request_payload, response_payload FROM session_draw_receipts
           WHERE owner_id = ? AND session_id = ? AND idempotency_key = ?`,
        )
        .get(ownerId, id, parsed.data.idempotency_key) as
        | { request_payload: string | null; response_payload: string }
        | undefined;
      if (receipt) {
        if (receipt.request_payload !== requestPayload)
          throw new DomainError(
            "CONFLICT",
            "Idempotency key was already used with different draw filters",
            "idempotency_key",
          );
        return JSON.parse(receipt.response_payload) as {
          draw: CardDraw;
          exhaustion_explanation: string | null;
        };
      }
      const existing = this.currentDraw(ownerId, id);
      if (existing) {
        const stored = this.database
          .prepare(
            "SELECT exhaustion_explanation FROM card_draws WHERE owner_id = ? AND id = ?",
          )
          .get(ownerId, existing.id) as {
          exhaustion_explanation: string | null;
        };
        const result = {
          draw: existing,
          exhaustion_explanation: stored.exhaustion_explanation,
        };
        this.storeDrawReceipt(
          ownerId,
          id,
          parsed.data.idempotency_key,
          requestPayload,
          result,
        );
        return result;
      }
      const cards = new CardService(
        this.database,
        this.now,
        this.makeId,
        this.random,
      );
      const result = cards.draw(ownerId, {
        ...parsed.data,
        idempotency_key: this.sessionKey(
          id,
          "draw",
          parsed.data.idempotency_key,
        ),
      });
      this.database
        .prepare(
          `UPDATE card_draws SET session_id = ?
           WHERE owner_id = ? AND id = ? AND session_id IS NULL`,
        )
        .run(id, ownerId, result.draw.id);
      const sessionResult = {
        ...result,
        draw: { ...result.draw, session_id: id },
      };
      this.storeDrawReceipt(
        ownerId,
        id,
        parsed.data.idempotency_key,
        requestPayload,
        sessionResult,
      );
      return sessionResult;
    });
    return transaction.immediate();
  }

  private storeDrawReceipt(
    ownerId: string,
    sessionId: string,
    idempotencyKey: string,
    requestPayload: string,
    result: { draw: CardDraw; exhaustion_explanation: string | null },
  ): void {
    this.database
      .prepare(
        `INSERT INTO session_draw_receipts
         (owner_id, session_id, idempotency_key, request_payload, response_payload)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        ownerId,
        sessionId,
        idempotencyKey,
        requestPayload,
        JSON.stringify(result),
      );
  }

  public skipDraw(ownerId: string, id: string, input: SkipCardInput): CardDraw {
    const parsed = skipCardSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const transaction = this.database.transaction(() => {
      const session = this.get(ownerId, id);
      if (session.status === "completed")
        throw new DomainError(
          "CONFLICT",
          "Completed sessions cannot skip cards",
        );
      const cards = new CardService(
        this.database,
        this.now,
        this.makeId,
        this.random,
      );
      const draw = cards.getDraw(ownerId, parsed.data.draw_id);
      if (draw.session_id !== id)
        throw new DomainError(
          "CONFLICT",
          "Only a draw from this session can be skipped",
        );
      return cards.skip(ownerId, {
        ...parsed.data,
        idempotency_key: this.sessionKey(
          id,
          "skip",
          parsed.data.idempotency_key,
        ),
      });
    });
    return transaction.immediate();
  }

  private sessionKey(id: string, operation: string, key: string): string {
    return createHash("sha256")
      .update(JSON.stringify([id, operation, key]))
      .digest("hex");
  }

  public addCard(
    ownerId: string,
    id: string,
    input: AddSessionCardInput,
  ): SessionCard {
    const parsed = addSessionCardSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const session = this.get(ownerId, id);
    if (session.status === "completed")
      throw new DomainError("CONFLICT", "Completed sessions cannot add cards");
    const payload = JSON.stringify({
      session_id: id,
      draw_id: parsed.data.draw_id ?? null,
      card_id: parsed.data.card_id ?? null,
    });
    const transaction = this.database.transaction(() => {
      const currentSession = this.get(ownerId, id);
      if (currentSession.status === "completed")
        throw new DomainError(
          "CONFLICT",
          "Completed sessions cannot add cards",
        );
      const replay = this.database
        .prepare(
          "SELECT * FROM session_cards WHERE owner_id = ? AND idempotency_key = ?",
        )
        .get(ownerId, parsed.data.idempotency_key) as
        SessionCardRow | undefined;
      if (replay) {
        if (replay.request_payload !== payload)
          throw new DomainError(
            "CONFLICT",
            "Idempotency key was already used for a different session card",
            "idempotency_key",
          );
        return sessionCardFromRow(replay);
      }

      const cards = new CardService(this.database, this.now, this.makeId);
      const draw = parsed.data.draw_id
        ? cards.getDraw(ownerId, parsed.data.draw_id)
        : null;
      if (draw && (draw.session_id !== id || draw.status !== "drawn"))
        throw new DomainError(
          "CONFLICT",
          "Only the session's current unhandled draw can be used",
        );
      const card = draw
        ? draw.card_snapshot
        : cards.get(ownerId, parsed.data.card_id!);
      const addition: SessionCard = {
        id: this.makeId(),
        owner_id: ownerId,
        session_id: id,
        card_id: card.id,
        draw_id: draw?.id ?? null,
        card_snapshot: card,
        added_at: this.now().toISOString(),
      };
      this.database
        .prepare(
          `INSERT INTO session_cards
           (id, owner_id, session_id, card_id, draw_id, card_snapshot, added_at, idempotency_key, request_payload)
           VALUES (@id, @owner_id, @session_id, @card_id, @draw_id, @card_snapshot, @added_at, @idempotency_key, @request_payload)`,
        )
        .run({
          ...addition,
          card_snapshot: JSON.stringify(addition.card_snapshot),
          idempotency_key: parsed.data.idempotency_key,
          request_payload: payload,
        });
      if (draw)
        this.database
          .prepare(
            "UPDATE card_draws SET status = 'used' WHERE owner_id = ? AND id = ? AND status = 'drawn'",
          )
          .run(ownerId, draw.id);
      return addition;
    });
    return transaction.immediate();
  }

  public listCards(ownerId: string, id: string): SessionCard[] {
    this.get(ownerId, id);
    return (
      this.database
        .prepare(
          `SELECT * FROM session_cards WHERE owner_id = ? AND session_id = ?
           ORDER BY added_at ASC, id ASC`,
        )
        .all(ownerId, id) as SessionCardRow[]
    ).map(sessionCardFromRow);
  }

  public sharedMaterials(ownerId: string, id: string): SharedSessionMaterials {
    const session = this.get(ownerId, id);
    return {
      id: session.id,
      effective_at: session.effective_at,
      timezone: session.timezone,
      participant_labels: session.participant_labels,
      status: session.status,
      cards: this.listCards(ownerId, id).map((card) => {
        const addition = { ...card };
        const snapshot = { ...card.card_snapshot };
        delete (addition as Partial<SessionCard>).owner_id;
        delete (snapshot as Partial<Card>).owner_id;
        return { ...addition, card_snapshot: snapshot };
      }),
    };
  }

  public list(
    ownerId: string,
    input: SessionListQuery,
  ): { items: ConversationSession[]; next_cursor: string | null } {
    const parsed = sessionListQuerySchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const cursor = parsed.data.cursor
      ? decodeCursor(parsed.data.cursor)
      : undefined;
    const rows = this.database
      .prepare(
        `SELECT * FROM conversation_sessions
         WHERE owner_id = @owner_id
           AND (@status IS NULL OR status = @status)
           AND (@cursor_created_at IS NULL OR created_at > @cursor_created_at
             OR (created_at = @cursor_created_at AND id > @cursor_id))
         ORDER BY created_at ASC, id ASC
         LIMIT @fetch_limit`,
      )
      .all({
        owner_id: ownerId,
        status: parsed.data.status ?? null,
        cursor_created_at: cursor?.created_at ?? null,
        cursor_id: cursor?.id ?? null,
        fetch_limit: parsed.data.limit + 1,
      }) as SessionRow[];
    const sessions = rows.map(sessionFromRow);
    const items = sessions.slice(0, parsed.data.limit);
    return {
      items,
      next_cursor:
        sessions.length > parsed.data.limit
          ? encodeCursor(items[items.length - 1]!)
          : null,
    };
  }

  public complete(ownerId: string, id: string): ConversationSession {
    const transaction = this.database.transaction(() => {
      const existing = this.get(ownerId, id);
      if (existing.status === "completed")
        throw new DomainError("CONFLICT", "Session is already completed");
      const updatedAt = this.now().toISOString();
      const result = this.database
        .prepare(
          `UPDATE conversation_sessions SET status = 'completed', updated_at = ?
           WHERE owner_id = ? AND id = ? AND status = 'active'`,
        )
        .run(updatedAt, ownerId, id);
      if (result.changes !== 1)
        throw new DomainError("CONFLICT", "Session is already completed");
      return {
        ...existing,
        status: "completed" as const,
        updated_at: updatedAt,
      };
    });
    return transaction.immediate();
  }

  public update(
    ownerId: string,
    id: string,
    patch: unknown,
  ): ConversationSession {
    const parsed = updateSessionSchema.safeParse(patch);
    if (!parsed.success) throw validationError(parsed.error);
    const transaction = this.database.transaction(() => {
      const existing = this.get(ownerId, id);
      if (existing.status === "completed")
        throw new DomainError(
          "CONFLICT",
          "Completed sessions cannot be updated",
        );
      const next = {
        ...existing,
        ...parsed.data,
        updated_at: this.now().toISOString(),
      };
      this.database
        .prepare(
          `UPDATE conversation_sessions SET effective_at = @effective_at, timezone = @timezone,
       participant_labels = @participant_labels, private_reflection = @private_reflection,
       updated_at = @updated_at WHERE owner_id = @owner_id AND id = @id`,
        )
        .run({
          ...next,
          participant_labels: JSON.stringify(next.participant_labels),
        });
      return next;
    });
    return transaction.immediate();
  }

  public delete(ownerId: string, id: string): { id: string; deleted: true } {
    this.get(ownerId, id);
    const transaction = this.database.transaction(() => {
      this.database
        .prepare(
          "DELETE FROM session_draw_receipts WHERE owner_id = ? AND session_id = ?",
        )
        .run(ownerId, id);
      this.database
        .prepare("DELETE FROM card_draws WHERE owner_id = ? AND session_id = ?")
        .run(ownerId, id);
      this.database
        .prepare(
          "DELETE FROM conversation_sessions WHERE owner_id = ? AND id = ?",
        )
        .run(ownerId, id);
    });
    transaction.immediate();
    return { id, deleted: true };
  }
}

export class SavedMemoryService {
  public constructor(
    private readonly database: Database.Database,
    private readonly now: () => Date = () => new Date(),
    private readonly makeId: () => string = randomUUID,
  ) {
    database.pragma("foreign_keys = ON");
    database.exec(migration);
  }

  public create(ownerId: string, input: unknown): SavedMemory {
    const parsed = saveMemorySchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const payload = JSON.stringify(parsed.data);
    const create = this.database.transaction(() => {
      const replay = this.replay<SavedMemory>(
        ownerId,
        "create_memory",
        parsed.data.idempotency_key,
        payload,
      );
      if (replay) return replay;
      if (parsed.data.session_id)
        this.requireOwnedSession(ownerId, parsed.data.session_id);
      const timestamp = this.now().toISOString();
      const memory: SavedMemory = {
        id: this.makeId(),
        owner_id: ownerId,
        session_id: parsed.data.session_id,
        subject_label: parsed.data.subject_label,
        supplied_by_label: parsed.data.supplied_by_label,
        content: parsed.data.content,
        sensitivity: parsed.data.sensitivity,
        consent_note: parsed.data.consent_note,
        confirmed_at: timestamp,
        created_at: timestamp,
        updated_at: timestamp,
      };
      this.database
        .prepare(
          `INSERT INTO saved_memories
         (id, owner_id, session_id, subject_label, supplied_by_label, content,
          sensitivity, consent_note, confirmed_at, created_at, updated_at)
         VALUES (@id, @owner_id, @session_id, @subject_label, @supplied_by_label,
          @content, @sensitivity, @consent_note, @confirmed_at, @created_at, @updated_at)`,
        )
        .run(memory);
      this.record(
        ownerId,
        "create_memory",
        parsed.data.idempotency_key,
        memory.id,
        payload,
        memory,
      );
      return memory;
    });
    return create.immediate();
  }

  public get(ownerId: string, id: string): SavedMemory {
    const memory = this.database
      .prepare("SELECT * FROM saved_memories WHERE owner_id = ? AND id = ?")
      .get(ownerId, id) as SavedMemory | undefined;
    if (!memory) throw new DomainError("NOT_FOUND", "Saved memory not found");
    return memory;
  }

  public list(
    ownerId: string,
    query: unknown = {},
  ): { items: SavedMemory[]; next_cursor: string | null } {
    const parsed = listMemoriesSchema.safeParse(query);
    if (!parsed.success) throw validationError(parsed.error);
    const cursor = parsed.data.cursor
      ? decodeCursor(parsed.data.cursor)
      : undefined;
    const rows = this.database
      .prepare(
        `SELECT * FROM saved_memories
         WHERE owner_id = @owner_id
           AND (@session_id IS NULL OR session_id = @session_id)
           AND (@subject_label IS NULL OR subject_label = @subject_label)
           AND (@cursor_created_at IS NULL OR created_at > @cursor_created_at
             OR (created_at = @cursor_created_at AND id > @cursor_id))
         ORDER BY created_at, id LIMIT @fetch_limit`,
      )
      .all({
        owner_id: ownerId,
        session_id: parsed.data.session_id ?? null,
        subject_label: parsed.data.subject_label ?? null,
        cursor_created_at: cursor?.created_at ?? null,
        cursor_id: cursor?.id ?? null,
        fetch_limit: parsed.data.limit + 1,
      }) as SavedMemory[];
    const hasMore = rows.length > parsed.data.limit;
    const items = rows.slice(0, parsed.data.limit);
    const last = items[items.length - 1];
    return {
      items,
      next_cursor:
        hasMore && last
          ? encodeCursor({ created_at: last.created_at, id: last.id })
          : null,
    };
  }

  public update(ownerId: string, id: string, patch: unknown): SavedMemory {
    const parsed = updateMemorySchema.safeParse(patch);
    if (!parsed.success) throw validationError(parsed.error);
    const payload = JSON.stringify({ id, ...parsed.data });
    const confirmationRequired = [
      "content",
      "supplied_by_label",
      "sensitivity",
    ].some((field) => field in parsed.data);
    if (confirmationRequired && parsed.data.confirmed !== true)
      throw new DomainError(
        "VALIDATION_ERROR",
        "Content, supplier, or sensitivity changes require confirmed: true",
        "confirmed",
      );
    const update = this.database.transaction(() => {
      const replay = this.replay<SavedMemory>(
        ownerId,
        "update_memory",
        parsed.data.idempotency_key,
        payload,
      );
      if (replay) return replay;
      const existing = this.get(ownerId, id);
      if (parsed.data.session_id)
        this.requireOwnedSession(ownerId, parsed.data.session_id);
      const timestamp = this.now().toISOString();
      const next: SavedMemory = {
        ...existing,
        ...parsed.data,
        confirmed_at: confirmationRequired ? timestamp : existing.confirmed_at,
        updated_at: timestamp,
      };
      delete (
        next as SavedMemory & { confirmed?: true; idempotency_key?: string }
      ).confirmed;
      delete (next as SavedMemory & { idempotency_key?: string })
        .idempotency_key;
      this.database
        .prepare(
          `UPDATE saved_memories SET session_id = @session_id,
         subject_label = @subject_label, supplied_by_label = @supplied_by_label,
         content = @content, sensitivity = @sensitivity, consent_note = @consent_note,
         confirmed_at = @confirmed_at, updated_at = @updated_at
         WHERE owner_id = @owner_id AND id = @id`,
        )
        .run(next);
      this.record(
        ownerId,
        "update_memory",
        parsed.data.idempotency_key,
        id,
        payload,
        next,
      );
      return next;
    });
    return update.immediate();
  }

  public delete(
    ownerId: string,
    id: string,
    input: unknown,
  ): { id: string; deleted: true } {
    const parsed = deleteMemorySchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const payload = JSON.stringify({ id, ...parsed.data });
    const response = { id, deleted: true as const };
    const remove = this.database.transaction(() => {
      const replay = this.replay<{ id: string; deleted: true }>(
        ownerId,
        "delete_memory",
        parsed.data.idempotency_key,
        payload,
      );
      if (replay) return replay;
      this.get(ownerId, id);
      this.database
        .prepare("DELETE FROM saved_memories WHERE owner_id = ? AND id = ?")
        .run(ownerId, id);
      this.database
        .prepare(
          "DELETE FROM memory_receipts WHERE owner_id = ? AND memory_id = ?",
        )
        .run(ownerId, id);
      this.record(
        ownerId,
        "delete_memory",
        parsed.data.idempotency_key,
        null,
        payload,
        response,
      );
      return response;
    });
    return remove.immediate();
  }

  private replay<T>(
    ownerId: string,
    operation: string,
    key: string,
    payload: string,
  ): T | undefined {
    const receipt = this.database
      .prepare(
        `SELECT request_hash, response_payload FROM memory_receipts
         WHERE owner_id = ? AND operation = ? AND idempotency_key = ?`,
      )
      .get(ownerId, operation, key) as
      { request_hash: string; response_payload: string } | undefined;
    if (!receipt) return undefined;
    if (
      receipt.request_hash !==
      createHash("sha256").update(payload).digest("hex")
    )
      throw new DomainError(
        "CONFLICT",
        "Idempotency key was already used with a different request",
        "idempotency_key",
      );
    return JSON.parse(receipt.response_payload) as T;
  }

  private record(
    ownerId: string,
    operation: string,
    key: string,
    memoryId: string | null,
    payload: string,
    response: unknown,
  ): void {
    this.database
      .prepare(
        `INSERT INTO memory_receipts
         (owner_id, operation, idempotency_key, memory_id, request_hash, response_payload)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ownerId,
        operation,
        key,
        memoryId,
        createHash("sha256").update(payload).digest("hex"),
        JSON.stringify(response),
      );
  }

  private requireOwnedSession(ownerId: string, id: string): void {
    const session = this.database
      .prepare(
        "SELECT 1 FROM conversation_sessions WHERE owner_id = ? AND id = ?",
      )
      .get(ownerId, id);
    if (!session)
      throw new DomainError("NOT_FOUND", "Conversation session not found");
  }
}

export class InvitationScheduleService {
  public constructor(
    private readonly database: Database.Database,
    private readonly now: () => Date = () => new Date(),
    private readonly makeId: () => string = randomUUID,
  ) {
    database.exec(migration);
  }

  public create(ownerId: string, input: unknown): InvitationSchedule {
    const parsed = createInvitationScheduleSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const { idempotency_key: key, ...scheduleInput } = parsed.data;
    const payload = JSON.stringify(scheduleInput);
    return this.database
      .transaction(() => {
        const replay = this.replay<InvitationSchedule>(
          ownerId,
          "create",
          key,
          payload,
        );
        if (replay) return replay;
        const timestamp = this.now().toISOString();
        const schedule: InvitationSchedule = {
          id: this.makeId(),
          owner_id: ownerId,
          ...scheduleInput,
          enabled_at: scheduleInput.enabled ? timestamp : null,
          created_at: timestamp,
          updated_at: timestamp,
        };
        this.database
          .prepare(
            `INSERT INTO invitation_schedules
         (id, owner_id, days_of_week, local_time, timezone, enabled,
          quiet_hours, enabled_at, created_at, updated_at)
         VALUES (@id, @owner_id, @days_of_week, @local_time, @timezone, @enabled,
          @quiet_hours, @enabled_at, @created_at, @updated_at)`,
          )
          .run({
            ...schedule,
            days_of_week: JSON.stringify(schedule.days_of_week),
            quiet_hours: schedule.quiet_hours
              ? JSON.stringify(schedule.quiet_hours)
              : null,
            enabled: schedule.enabled ? 1 : 0,
          });
        this.record(ownerId, "create", key, schedule.id, payload, schedule);
        return schedule;
      })
      .immediate();
  }

  public get(ownerId: string, id: string): InvitationSchedule {
    const row = this.database
      .prepare(
        "SELECT * FROM invitation_schedules WHERE owner_id = ? AND id = ?",
      )
      .get(ownerId, id) as InvitationScheduleRow | undefined;
    if (!row)
      throw new DomainError("NOT_FOUND", "Invitation schedule not found");
    return invitationScheduleFromRow(row);
  }

  public list(
    ownerId: string,
    query: InvitationScheduleListQuery = {},
  ): { items: InvitationSchedule[]; next_cursor: string | null } {
    const parsed = invitationScheduleListQuerySchema.safeParse(query);
    if (!parsed.success) throw validationError(parsed.error);
    const cursor = parsed.data.cursor
      ? decodeCursor(parsed.data.cursor)
      : undefined;
    const rows = this.database
      .prepare(
        `SELECT * FROM invitation_schedules
         WHERE owner_id = @owner_id
           AND (@enabled IS NULL OR enabled = @enabled)
           AND (@cursor_created_at IS NULL OR created_at > @cursor_created_at
             OR (created_at = @cursor_created_at AND id > @cursor_id))
         ORDER BY created_at, id LIMIT @fetch_limit`,
      )
      .all({
        owner_id: ownerId,
        enabled:
          parsed.data.enabled === undefined
            ? null
            : parsed.data.enabled
              ? 1
              : 0,
        cursor_created_at: cursor?.created_at ?? null,
        cursor_id: cursor?.id ?? null,
        fetch_limit: parsed.data.limit + 1,
      }) as InvitationScheduleRow[];
    const schedules = rows.map(invitationScheduleFromRow);
    const items = schedules.slice(0, parsed.data.limit);
    const last = items[items.length - 1];
    return {
      items,
      next_cursor:
        schedules.length > parsed.data.limit && last
          ? encodeCursor(last)
          : null,
    };
  }

  public update(
    ownerId: string,
    id: string,
    patch: unknown,
  ): InvitationSchedule {
    const parsed = updateInvitationScheduleSchema.safeParse(patch);
    if (!parsed.success) throw validationError(parsed.error);
    const { idempotency_key: key, ...changes } = parsed.data;
    const payload = JSON.stringify({ id, ...changes });
    return this.database
      .transaction(() => {
        const replay = this.replay<InvitationSchedule>(
          ownerId,
          "update",
          key,
          payload,
        );
        if (replay) return replay;
        const existing = this.get(ownerId, id);
        const timestamp = this.now().toISOString();
        const next: InvitationSchedule = {
          ...existing,
          ...changes,
          enabled_at:
            changes.enabled === true && !existing.enabled
              ? timestamp
              : changes.enabled === false
                ? null
                : existing.enabled_at,
          updated_at: timestamp,
        };
        this.database
          .prepare(
            `UPDATE invitation_schedules SET days_of_week = @days_of_week,
         local_time = @local_time, timezone = @timezone, enabled = @enabled,
         quiet_hours = @quiet_hours, enabled_at = @enabled_at, updated_at = @updated_at
         WHERE owner_id = @owner_id AND id = @id`,
          )
          .run({
            ...next,
            days_of_week: JSON.stringify(next.days_of_week),
            quiet_hours: next.quiet_hours
              ? JSON.stringify(next.quiet_hours)
              : null,
            enabled: next.enabled ? 1 : 0,
          });
        this.record(ownerId, "update", key, id, payload, next);
        return next;
      })
      .immediate();
  }

  public delete(
    ownerId: string,
    id: string,
    input: unknown,
  ): { id: string; deleted: true } {
    const parsed = deleteInvitationScheduleSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const payload = JSON.stringify({ id });
    return this.database
      .transaction(() => {
        const replay = this.replay<{ id: string; deleted: true }>(
          ownerId,
          "delete",
          parsed.data.idempotency_key,
          payload,
        );
        if (replay) return replay;
        this.get(ownerId, id);
        this.database
          .prepare(
            "DELETE FROM invitation_schedules WHERE owner_id = ? AND id = ?",
          )
          .run(ownerId, id);
        const response = { id, deleted: true as const };
        this.record(
          ownerId,
          "delete",
          parsed.data.idempotency_key,
          null,
          payload,
          response,
        );
        return response;
      })
      .immediate();
  }

  public generate(ownerId: string, from: Date, through: Date): Invitation[] {
    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(through.getTime()) ||
      from >= through ||
      through.getTime() - from.getTime() > 24 * 60 * 60 * 1000
    ) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "Occurrence window must be positive and no longer than 24 hours",
      );
    }
    return this.database
      .transaction(() => {
        const schedules = this.listAllEnabled(ownerId);
        const created: Invitation[] = [];
        for (const schedule of schedules) {
          for (const occurrence of this.findOccurrences(
            schedule,
            from,
            through,
          )) {
            if (this.isQuiet(schedule, occurrence.localTime)) continue;
            const invitation: Invitation = {
              id: this.makeId(),
              owner_id: ownerId,
              schedule_id: schedule.id,
              local_date: occurrence.localDate,
              scheduled_local_time: schedule.local_time,
              scheduled_at: occurrence.instant.toISOString(),
              created_at: this.now().toISOString(),
            };
            const result = this.database
              .prepare(
                `INSERT OR IGNORE INTO invitations
               (id, owner_id, schedule_id, local_date, scheduled_local_time,
                scheduled_at, created_at)
               VALUES (@id, @owner_id, @schedule_id, @local_date,
                @scheduled_local_time, @scheduled_at, @created_at)`,
              )
              .run(invitation);
            if (result.changes === 1) created.push(invitation);
          }
        }
        return created;
      })
      .immediate();
  }

  public evaluate(ownerId: string, through: Date = this.now()): Invitation[] {
    if (Number.isNaN(through.getTime()))
      throw new DomainError("VALIDATION_ERROR", "Evaluation time is invalid");
    return this.database
      .transaction(() => {
        const state = this.database
          .prepare(
            "SELECT last_evaluated_at FROM invitation_worker_state WHERE owner_id = ?",
          )
          .get(ownerId) as { last_evaluated_at: string } | undefined;
        const horizon = through.getTime() - 24 * 60 * 60 * 1000;
        const previous = state
          ? new Date(state.last_evaluated_at).getTime()
          : horizon;
        const created = this.generateNewest(
          ownerId,
          new Date(Math.max(previous, horizon)),
          through,
        );
        this.database
          .prepare(
            `INSERT INTO invitation_worker_state (owner_id, last_evaluated_at)
             VALUES (?, ?)
             ON CONFLICT(owner_id) DO UPDATE SET last_evaluated_at = excluded.last_evaluated_at`,
          )
          .run(ownerId, through.toISOString());
        return created;
      })
      .immediate();
  }

  public listInvitations(
    ownerId: string,
    query: InvitationListQuery = {},
  ): { items: Invitation[]; next_cursor: string | null } {
    const parsed = invitationListQuerySchema.safeParse(query);
    if (!parsed.success) throw validationError(parsed.error);
    const cursor = parsed.data.cursor
      ? decodeCursor(parsed.data.cursor)
      : undefined;
    const rows = this.database
      .prepare(
        `SELECT * FROM invitations
         WHERE owner_id = @owner_id
           AND (@cursor_created_at IS NULL OR created_at > @cursor_created_at
             OR (created_at = @cursor_created_at AND id > @cursor_id))
         ORDER BY created_at, id LIMIT @fetch_limit`,
      )
      .all({
        owner_id: ownerId,
        cursor_created_at: cursor?.created_at ?? null,
        cursor_id: cursor?.id ?? null,
        fetch_limit: parsed.data.limit + 1,
      }) as Invitation[];
    const items = rows.slice(0, parsed.data.limit);
    const last = items[items.length - 1];
    return {
      items,
      next_cursor:
        rows.length > parsed.data.limit && last ? encodeCursor(last) : null,
    };
  }

  private generateNewest(
    ownerId: string,
    from: Date,
    through: Date,
  ): Invitation[] {
    const schedules = this.listAllEnabled(ownerId);
    const created: Invitation[] = [];
    for (const schedule of schedules) {
      const occurrences = this.findOccurrences(schedule, from, through);
      const occurrence = occurrences[occurrences.length - 1];
      if (!occurrence || this.isQuiet(schedule, occurrence.localTime)) continue;
      const invitation: Invitation = {
        id: this.makeId(),
        owner_id: ownerId,
        schedule_id: schedule.id,
        local_date: occurrence.localDate,
        scheduled_local_time: schedule.local_time,
        scheduled_at: occurrence.instant.toISOString(),
        created_at: this.now().toISOString(),
      };
      const result = this.database
        .prepare(
          `INSERT OR IGNORE INTO invitations
           (id, owner_id, schedule_id, local_date, scheduled_local_time,
            scheduled_at, created_at)
           VALUES (@id, @owner_id, @schedule_id, @local_date,
            @scheduled_local_time, @scheduled_at, @created_at)`,
        )
        .run(invitation);
      if (result.changes === 1) created.push(invitation);
    }
    return created;
  }

  private findOccurrences(
    schedule: InvitationSchedule,
    from: Date,
    through: Date,
  ): { instant: Date; localDate: string; localTime: string }[] {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: schedule.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    });
    const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const enabledAt = schedule.enabled_at
      ? new Date(schedule.enabled_at).getTime()
      : from.getTime();
    const lowerBound = Math.max(from.getTime(), enabledAt);
    const start = Math.ceil(lowerBound / 60_000) * 60_000;
    const found: { instant: Date; localDate: string; localTime: string }[] = [];
    for (let time = start; time < through.getTime(); time += 60_000) {
      const instant = new Date(time);
      const parts = Object.fromEntries(
        formatter.formatToParts(instant).map((part) => [part.type, part.value]),
      );
      const localTime = `${parts.hour}:${parts.minute}`;
      if (
        localTime === schedule.local_time &&
        schedule.days_of_week.includes(weekdays.indexOf(parts.weekday))
      ) {
        found.push({
          instant,
          localDate: `${parts.year}-${parts.month}-${parts.day}`,
          localTime,
        });
      }
    }
    return found;
  }

  private listAllEnabled(ownerId: string): InvitationSchedule[] {
    const schedules: InvitationSchedule[] = [];
    let cursor: string | undefined;
    do {
      const page = this.list(ownerId, { limit: 100, enabled: true, cursor });
      schedules.push(...page.items);
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
    return schedules;
  }

  private isQuiet(schedule: InvitationSchedule, localTime: string): boolean {
    const quiet = schedule.quiet_hours;
    if (!quiet) return false;
    return quiet.start < quiet.end
      ? localTime >= quiet.start && localTime < quiet.end
      : localTime >= quiet.start || localTime < quiet.end;
  }

  private replay<T>(
    ownerId: string,
    operation: string,
    key: string,
    payload: string,
  ): T | undefined {
    const receipt = this.database
      .prepare(
        `SELECT request_hash, response_payload FROM invitation_schedule_receipts
       WHERE owner_id = ? AND operation = ? AND idempotency_key = ?`,
      )
      .get(ownerId, operation, key) as
      { request_hash: string; response_payload: string } | undefined;
    if (!receipt) return undefined;
    const hash = createHash("sha256").update(payload).digest("hex");
    if (receipt.request_hash !== hash) {
      throw new DomainError(
        "CONFLICT",
        "Idempotency key was already used with a different request",
      );
    }
    return JSON.parse(receipt.response_payload) as T;
  }

  private record(
    ownerId: string,
    operation: string,
    key: string,
    scheduleId: string | null,
    payload: string,
    response: unknown,
  ): void {
    this.database
      .prepare(
        `INSERT INTO invitation_schedule_receipts
       (owner_id, operation, idempotency_key, schedule_id, request_hash, response_payload)
       VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ownerId,
        operation,
        key,
        scheduleId,
        createHash("sha256").update(payload).digest("hex"),
        JSON.stringify(response),
      );
  }
}

const exportTables = [
  "decks",
  "cards",
  "card_draws",
  "favorites",
  "conversation_sessions",
  "session_cards",
  "saved_memories",
  "invitation_schedules",
  "invitations",
] as const;

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value : String(value);
  return /[",\r\n]/.test(text) ? `"${text.split('"').join('""')}"` : text;
}

function csvForRows(
  columns: string[],
  rows: Record<string, unknown>[],
): string {
  const lines = [
    columns.map(csvCell).join(","),
    ...rows.map((row) =>
      columns.map((column) => csvCell(row[column])).join(","),
    ),
  ];
  return `${lines.join("\n")}\n`;
}

export class OwnerDataService {
  public constructor(
    private readonly database: Database.Database,
    private readonly artifactDirectory: string,
    private readonly clock: () => Date = () => new Date(),
  ) {
    database.exec(migration);
  }

  public export(ownerId: string, input: ExportDataInput): ExportArtifact {
    const parsed = exportDataSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const createdAt = this.clock().toISOString();
    const records = this.database.transaction(() =>
      Object.fromEntries(
        exportTables.map((table) => [
          table,
          this.database
            .prepare(`SELECT * FROM ${table} WHERE owner_id = ? ORDER BY rowid`)
            .all(ownerId),
        ]),
      ),
    )();
    const directory = resolve(this.artifactDirectory);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const artifactName = `love-export-${createdAt.replace(/:/g, "-")}-${randomUUID()}`;
    if (parsed.data.format === "csv") {
      const artifactPath = join(directory, artifactName);
      mkdirSync(artifactPath, { mode: 0o700 });
      for (const table of exportTables) {
        const columns = (
          this.database.prepare(`PRAGMA table_info(${table})`).all() as Array<{
            name: string;
          }>
        ).map(({ name }) => name);
        writeFileSync(
          join(artifactPath, `${table}.csv`),
          csvForRows(columns, records[table] as Record<string, unknown>[]),
          { encoding: "utf8", mode: 0o600 },
        );
      }
      return {
        format: "csv",
        artifact_path: artifactPath,
        created_at: createdAt,
      };
    }
    const artifactPath = join(directory, `${artifactName}.json`);
    writeFileSync(
      artifactPath,
      JSON.stringify({ schema_version: 1, exported_at: createdAt, records }),
      { encoding: "utf8", mode: 0o600 },
    );
    return {
      format: "json",
      artifact_path: artifactPath,
      created_at: createdAt,
    };
  }

  public deleteAll(
    ownerId: string,
    input: DeleteAllDataInput,
  ): DeleteAllDataReceipt {
    const parsed = deleteAllDataSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    return this.database
      .transaction(() => {
        const existing = this.database
          .prepare(
            `SELECT deleted_at FROM owner_deletion_receipts
             WHERE owner_id = ? AND idempotency_key = ?`,
          )
          .get(ownerId, parsed.data.idempotency_key) as
          { deleted_at: string } | undefined;
        if (existing) {
          return {
            deleted: true as const,
            owner_id: ownerId,
            deleted_at: existing.deleted_at,
          };
        }
        const deletedAt = this.clock().toISOString();
        for (const table of [
          "invitations",
          "invitation_worker_state",
          "invitation_schedule_receipts",
          "invitation_schedules",
          "memory_receipts",
          "saved_memories",
          "session_draw_receipts",
          "session_cards",
          "conversation_sessions",
          "favorites",
          "card_draws",
          "operation_receipts",
          "companion_creation_receipts",
        ]) {
          this.database
            .prepare(`DELETE FROM ${table} WHERE owner_id = ?`)
            .run(ownerId);
        }
        this.database
          .prepare("DELETE FROM cards WHERE owner_id = ? AND origin = 'custom'")
          .run(ownerId);
        this.database
          .prepare(
            "DELETE FROM decks WHERE owner_id = ? AND catalog_origin = 'custom'",
          )
          .run(ownerId);
        this.database
          .prepare(
            `INSERT INTO owner_deletion_receipts
             (owner_id, idempotency_key, deleted_at) VALUES (?, ?, ?)`,
          )
          .run(ownerId, parsed.data.idempotency_key, deletedAt);
        return {
          deleted: true as const,
          owner_id: ownerId,
          deleted_at: deletedAt,
        };
      })
      .immediate();
  }
}

export function openDatabase(path: string): Database.Database {
  return new Database(path);
}
