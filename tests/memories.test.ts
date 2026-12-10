import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ConversationSessionService,
  SavedMemoryService,
} from "../src/database";
import { DomainError } from "../src/domain";

describe("SavedMemoryService lifecycle", () => {
  it("requires confirmation and supports owner-scoped CRUD", () => {
    const database = new Database(":memory:");
    let timestamp = "2026-12-10T09:50:00.000Z";
    const now = () => new Date(timestamp);
    const sessions = new ConversationSessionService(
      database,
      now,
      () => "session-1",
    );
    sessions.create("owner-1", {
      effective_at: "2026-12-10T01:50:00-08:00",
      timezone: "America/Los_Angeles",
    });
    const memories = new SavedMemoryService(database, now, () => "memory-1");
    const input = {
      idempotency_key: "create-1",
      session_id: "session-1",
      subject_label: "A loved one",
      supplied_by_label: "A loved one",
      content: "They value unrushed mornings.",
      sensitivity: "sensitive" as const,
      consent_note: "They asked me to remember this.",
    };

    expect(() => memories.create("owner-1", input)).toThrowError(
      expect.objectContaining({ code: "VALIDATION_ERROR" }),
    );
    const created = memories.create("owner-1", { ...input, confirmed: true });
    expect(created).toMatchObject({
      id: "memory-1",
      confirmed_at: "2026-12-10T09:50:00.000Z",
    });
    expect(memories.get("owner-1", created.id)).toEqual(created);
    expect(() => memories.get("owner-2", created.id)).toThrow(DomainError);

    timestamp = "2026-12-10T09:51:00.000Z";
    expect(() =>
      memories.update("owner-1", created.id, {
        idempotency_key: "unconfirmed-update",
        content: "Changed",
      }),
    ).toThrow(/confirmed: true/);
    expect(memories.get("owner-1", created.id).content).toBe(input.content);
    const relabeled = memories.update("owner-1", created.id, {
      idempotency_key: "update-label",
      subject_label: "Someone close",
    });
    expect(relabeled).toMatchObject({
      subject_label: "Someone close",
      confirmed_at: "2026-12-10T09:50:00.000Z",
    });
    const updated = memories.update("owner-1", created.id, {
      idempotency_key: "update-content",
      content: "They value slow, unrushed mornings.",
      confirmed: true,
    });
    expect(updated).toMatchObject({
      content: "They value slow, unrushed mornings.",
      confirmed_at: "2026-12-10T09:51:00.000Z",
    });
    expect(
      memories.delete("owner-1", created.id, { idempotency_key: "delete-1" }),
    ).toEqual({
      id: "memory-1",
      deleted: true,
    });
    expect(() => memories.get("owner-1", created.id)).toThrow(DomainError);
  });

  it("rejects invalid patches without changing stored content", () => {
    const database = new Database(":memory:");
    const memories = new SavedMemoryService(
      database,
      undefined,
      () => "memory-1",
    );
    const created = memories.create("owner-1", {
      idempotency_key: "create-1",
      content: "Keep this exact content.",
      sensitivity: "private",
      confirmed: true,
    });

    expect(() =>
      memories.update("owner-1", created.id, {
        idempotency_key: "empty-update",
      }),
    ).toThrow(/memory field/);
    expect(() =>
      memories.update("owner-1", created.id, {
        idempotency_key: "undefined-update",
        consent_note: undefined,
      }),
    ).toThrow(/cannot be undefined/);
    expect(memories.get("owner-1", created.id).content).toBe(
      "Keep this exact content.",
    );
  });

  it("rejects linking a memory to another owner's session", () => {
    const database = new Database(":memory:");
    new ConversationSessionService(
      database,
      undefined,
      () => "session-1",
    ).create("owner-1", {
      effective_at: "2026-12-10T09:50:00Z",
      timezone: "UTC",
    });
    const memories = new SavedMemoryService(database);
    expect(() =>
      memories.create("owner-2", {
        idempotency_key: "create-1",
        session_id: "session-1",
        content: "Private",
        sensitivity: "private",
        confirmed: true,
      }),
    ).toThrowError(expect.objectContaining({ code: "NOT_FOUND" }));
  });

  it("lists deterministically with owner isolation, filters, and cursors", () => {
    const database = new Database(":memory:");
    const sessions = new ConversationSessionService(
      database,
      () => new Date("2026-12-10T10:05:00.000Z"),
      () => "session-1",
    );
    sessions.create("owner-1", {
      effective_at: "2026-12-10T10:05:00Z",
      timezone: "UTC",
    });
    let id = 0;
    const memories = new SavedMemoryService(
      database,
      () => new Date("2026-12-10T10:05:00.000Z"),
      () => `memory-${++id}`,
    );
    const save = (owner: string, subject: string, session_id?: string) =>
      memories.create(owner, {
        idempotency_key: `create-${owner}-${subject}-${id + 1}`,
        session_id,
        subject_label: subject,
        content: `Remember ${subject}`,
        sensitivity: "private",
        confirmed: true,
      });
    save("owner-1", "Alpha", "session-1");
    save("owner-1", "Beta");
    save("owner-1", "Alpha");
    save("owner-2", "Alpha");

    const first = memories.list("owner-1", { limit: 2 });
    expect(first.items.map((memory) => memory.id)).toEqual([
      "memory-1",
      "memory-2",
    ]);
    expect(first.next_cursor).not.toBeNull();
    expect(
      memories
        .list("owner-1", { limit: 2, cursor: first.next_cursor! })
        .items.map((memory) => memory.id),
    ).toEqual(["memory-3"]);
    expect(
      memories
        .list("owner-1", { subject_label: "Alpha" })
        .items.map((memory) => memory.id),
    ).toEqual(["memory-1", "memory-3"]);
    expect(
      memories
        .list("owner-1", { session_id: "session-1" })
        .items.map((memory) => memory.id),
    ).toEqual(["memory-1"]);
    expect(memories.list("owner-2").items.map((memory) => memory.id)).toEqual([
      "memory-4",
    ]);
    expect(() => memories.list("owner-1", { cursor: "invalid" })).toThrow(
      /Cursor is malformed/,
    );
  });

  it("replays scoped receipts across instances and purges private payloads on delete", () => {
    const database = new Database(":memory:");
    const first = new SavedMemoryService(
      database,
      () => new Date("2026-12-10T10:20:00.000Z"),
      () => "memory-1",
    );
    const input = {
      idempotency_key: "shared-key",
      content: "Private exact words",
      sensitivity: "private" as const,
      confirmed: true as const,
    };
    const created = first.create("owner-1", input);
    const second = new SavedMemoryService(database);

    expect(second.create("owner-1", input)).toEqual(created);
    expect(() =>
      second.create("owner-1", { ...input, content: "Changed words" }),
    ).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
    expect(
      second.update("owner-1", created.id, {
        idempotency_key: "shared-key",
        subject_label: "Family",
      }).subject_label,
    ).toBe("Family");

    const deleted = second.delete("owner-1", created.id, {
      idempotency_key: "delete-key",
    });
    expect(
      second.delete("owner-1", created.id, { idempotency_key: "delete-key" }),
    ).toEqual(deleted);
    const retained = database
      .prepare("SELECT request_hash, response_payload FROM memory_receipts")
      .all() as Array<{ request_hash: string; response_payload: string }>;
    expect(retained).toEqual([
      expect.objectContaining({ response_payload: JSON.stringify(deleted) }),
    ]);
    expect(JSON.stringify(retained)).not.toContain("Private exact words");
  });

  it("cascades session-owned memories and their private receipts only", () => {
    const database = new Database(":memory:");
    const sessions = new ConversationSessionService(
      database,
      undefined,
      () => "session-1",
    );
    sessions.create("owner-1", {
      effective_at: "2026-12-10T10:50:00Z",
      timezone: "UTC",
    });
    let id = 0;
    const memories = new SavedMemoryService(
      database,
      undefined,
      () => `memory-${++id}`,
    );
    const linked = memories.create("owner-1", {
      idempotency_key: "linked",
      session_id: "session-1",
      content: "Session-private words",
      sensitivity: "private",
      confirmed: true,
    });
    const independent = memories.create("owner-1", {
      idempotency_key: "independent",
      content: "Independent words",
      sensitivity: "sensitive",
      confirmed: true,
    });

    sessions.delete("owner-1", "session-1");

    expect(() => memories.get("owner-1", linked.id)).toThrow(DomainError);
    expect(memories.get("owner-1", independent.id)).toEqual(independent);
    expect(
      JSON.stringify(database.prepare("SELECT * FROM memory_receipts").all()),
    ).not.toContain("Session-private words");
  });

  it("does not create memories when a session starts or completes", () => {
    const database = new Database(":memory:");
    const sessions = new ConversationSessionService(
      database,
      undefined,
      () => "session-1",
    );
    const memories = new SavedMemoryService(database);
    const session = sessions.create("owner-1", {
      effective_at: "2026-12-10T10:50:00Z",
      timezone: "UTC",
    });

    expect(memories.list("owner-1").items).toEqual([]);
    sessions.complete("owner-1", session.id);
    expect(memories.list("owner-1").items).toEqual([]);
  });

  it("survives database reopen and safely collapses concurrent retries", async () => {
    const directory = mkdtempSync(join(tmpdir(), "love-goblin-memory-"));
    const path = join(directory, "state.sqlite");
    try {
      const firstDatabase = new Database(path);
      const input = {
        idempotency_key: "retry-key",
        content: "Persist this memory",
        sensitivity: "private" as const,
        confirmed: true as const,
      };
      const first = new SavedMemoryService(
        firstDatabase,
        () => new Date("2026-12-10T10:50:00.000Z"),
        () => "memory-1",
      );
      const created = first.create("owner-1", input);
      firstDatabase.close();

      const reopenedDatabase = new Database(path);
      const reopened = new SavedMemoryService(reopenedDatabase);
      expect(reopened.get("owner-1", created.id)).toEqual(created);
      const retries = await Promise.all([
        Promise.resolve().then(() => reopened.create("owner-1", input)),
        Promise.resolve().then(() => reopened.create("owner-1", input)),
      ]);
      expect(retries).toEqual([created, created]);
      expect(reopened.list("owner-1").items).toEqual([created]);
      reopenedDatabase.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("replays the same create retry across separate database connections", () => {
    const directory = mkdtempSync(join(tmpdir(), "love-goblin-memory-retry-"));
    const path = join(directory, "state.sqlite");
    const firstDatabase = new Database(path);
    const secondDatabase = new Database(path);
    try {
      const input = {
        idempotency_key: "cross-connection-retry",
        content: "Keep one durable copy",
        sensitivity: "private" as const,
        confirmed: true as const,
      };
      const first = new SavedMemoryService(
        firstDatabase,
        () => new Date("2026-12-10T11:35:00.000Z"),
        () => "memory-1",
      );
      const second = new SavedMemoryService(
        secondDatabase,
        () => new Date("2026-12-10T11:36:00.000Z"),
        () => "memory-2",
      );

      const created = first.create("owner-1", input);
      expect(second.create("owner-1", input)).toEqual(created);
      expect(second.list("owner-1").items).toEqual([created]);
    } finally {
      secondDatabase.close();
      firstDatabase.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("merges updates against the latest row from another connection", () => {
    const directory = mkdtempSync(join(tmpdir(), "love-goblin-memory-update-"));
    const path = join(directory, "state.sqlite");
    const firstDatabase = new Database(path);
    const secondDatabase = new Database(path);
    try {
      const first = new SavedMemoryService(
        firstDatabase,
        () => new Date("2026-12-10T11:35:00.000Z"),
        () => "memory-1",
      );
      const second = new SavedMemoryService(
        secondDatabase,
        () => new Date("2026-12-10T11:36:00.000Z"),
      );
      const created = first.create("owner-1", {
        idempotency_key: "create",
        subject_label: "Original label",
        content: "Keep this memory",
        sensitivity: "private",
        confirmed: true,
      });

      first.update("owner-1", created.id, {
        idempotency_key: "change-label",
        subject_label: "Latest label",
      });
      const merged = second.update("owner-1", created.id, {
        idempotency_key: "add-note",
        consent_note: "Confirmed in conversation",
      });

      expect(merged).toMatchObject({
        subject_label: "Latest label",
        consent_note: "Confirmed in conversation",
      });
      expect(first.get("owner-1", created.id)).toEqual(merged);
    } finally {
      secondDatabase.close();
      firstDatabase.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
