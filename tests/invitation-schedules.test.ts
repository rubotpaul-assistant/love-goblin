import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { InvitationScheduleService } from "../src/database";
import { DomainError } from "../src/domain";

describe("InvitationScheduleService lifecycle", () => {
  it("supports validated owner-scoped create, list, update, and delete", () => {
    const database = new Database(":memory:");
    let timestamp = "2026-12-10T12:05:00.000Z";
    const schedules = new InvitationScheduleService(
      database,
      () => new Date(timestamp),
      () => "schedule-1",
    );
    const created = schedules.create("owner-1", {
      idempotency_key: "create-1",
      days_of_week: [1, 3, 5],
      local_time: "18:30",
      timezone: "America/Los_Angeles",
      quiet_hours: { start: "22:00", end: "07:00" },
    });
    expect(created).toMatchObject({
      id: "schedule-1",
      enabled: true,
      enabled_at: timestamp,
    });
    expect(schedules.list("owner-1")).toEqual({
      items: [created],
      next_cursor: null,
    });
    expect(schedules.list("owner-2").items).toEqual([]);
    expect(() => schedules.get("owner-2", created.id)).toThrow(DomainError);

    timestamp = "2026-12-10T12:06:00.000Z";
    const paused = schedules.update("owner-1", created.id, {
      idempotency_key: "pause-1",
      enabled: false,
    });
    expect(paused).toMatchObject({ enabled: false, enabled_at: null });
    const resumed = schedules.update("owner-1", created.id, {
      idempotency_key: "resume-1",
      enabled: true,
    });
    expect(resumed.enabled_at).toBe(timestamp);
    expect(
      schedules.delete("owner-1", created.id, { idempotency_key: "delete-1" }),
    ).toEqual({
      id: "schedule-1",
      deleted: true,
    });
    expect(schedules.list("owner-1").items).toEqual([]);
  });

  it("lists deterministically with enabled filters and cursor pagination", () => {
    const ids = ["schedule-b", "schedule-a", "schedule-c"];
    const schedules = new InvitationScheduleService(
      new Database(":memory:"),
      () => new Date("2026-12-10T12:05:00.000Z"),
      () => ids.shift()!,
    );
    const input = {
      idempotency_key: "create-b",
      days_of_week: [1],
      local_time: "09:00",
      timezone: "UTC",
    };
    schedules.create("owner-1", input);
    schedules.create("owner-1", { ...input, idempotency_key: "create-a" });
    schedules.create("owner-1", {
      ...input,
      idempotency_key: "create-c",
      enabled: false,
    });
    schedules.create("owner-2", input);

    const first = schedules.list("owner-1", { limit: 1, enabled: true });
    expect(first.items.map(({ id }) => id)).toEqual(["schedule-a"]);
    expect(first.next_cursor).not.toBeNull();
    const second = schedules.list("owner-1", {
      limit: 1,
      enabled: true,
      cursor: first.next_cursor!,
    });
    expect(second.items.map(({ id }) => id)).toEqual(["schedule-b"]);
    expect(second.next_cursor).toBeNull();
    expect(
      schedules.list("owner-1", { enabled: false }).items.map(({ id }) => id),
    ).toEqual(["schedule-c"]);
    expect(() => schedules.list("owner-1", { cursor: "malformed" })).toThrow(
      /Cursor is malformed/,
    );
  });

  it("rejects malformed schedules and equal quiet-hour boundaries", () => {
    const schedules = new InvitationScheduleService(new Database(":memory:"));
    const valid = {
      idempotency_key: "invalid",
      days_of_week: [1],
      local_time: "09:00",
      timezone: "UTC",
    };
    expect(() =>
      schedules.create("owner-1", {
        ...valid,
        quiet_hours: { start: "08:00", end: "08:00" },
      }),
    ).toThrow(/cannot be equal/);
    expect(() =>
      schedules.create("owner-1", { ...valid, days_of_week: [1, 1] }),
    ).toThrow(/unique/);
    expect(() =>
      schedules.create("owner-1", { ...valid, local_time: "25:00" }),
    ).toThrow(/24-hour/);
    expect(() =>
      schedules.create("owner-1", { ...valid, timezone: "Not/AZone" }),
    ).toThrow(/IANA/);
    expect(() =>
      schedules.create("owner-1", { ...valid, days_of_week: [7] }),
    ).toThrow();
    expect(() =>
      schedules.update("owner-1", "missing", { idempotency_key: "empty" }),
    ).toThrow(/Patch must contain/);
    expect(() =>
      schedules.update("owner-1", "missing", {
        idempotency_key: "undefined",
        enabled: undefined,
      }),
    ).toThrow(/cannot be undefined/);
  });

  it("persists paused schedules without quiet hours and updates their timing", () => {
    const schedules = new InvitationScheduleService(
      new Database(":memory:"),
      () => new Date("2026-12-10T12:05:00.000Z"),
      () => "schedule-2",
    );
    const created = schedules.create("owner-1", {
      idempotency_key: "create-2",
      days_of_week: [0, 6],
      local_time: "09:00",
      timezone: "UTC",
      enabled: false,
    });
    expect(created).toMatchObject({
      enabled: false,
      enabled_at: null,
      quiet_hours: null,
    });
    const updated = schedules.update("owner-1", created.id, {
      idempotency_key: "update-2",
      local_time: "10:15",
      quiet_hours: { start: "12:00", end: "13:00" },
    });
    expect(updated).toMatchObject({
      local_time: "10:15",
      enabled: false,
      quiet_hours: { start: "12:00", end: "13:00" },
    });
    expect(
      schedules.update("owner-1", created.id, {
        idempotency_key: "clear-quiet",
        quiet_hours: null,
      }).quiet_hours,
    ).toBeNull();
  });

  it("replays operation-scoped receipts and rejects changed requests", () => {
    const database = new Database(":memory:");
    const first = new InvitationScheduleService(
      database,
      () => new Date("2026-12-10T12:05:00.000Z"),
      () => "schedule-retry",
    );
    const input = {
      idempotency_key: "shared-key",
      days_of_week: [1],
      local_time: "09:00",
      timezone: "UTC",
    };
    const created = first.create("owner-1", input);
    const second = new InvitationScheduleService(database);
    expect(second.create("owner-1", input)).toEqual(created);
    expect(() =>
      second.create("owner-1", { ...input, local_time: "10:00" }),
    ).toThrow(/different request/);

    const updated = second.update("owner-1", created.id, {
      idempotency_key: "shared-key",
      enabled: false,
    });
    expect(
      first.update("owner-1", created.id, {
        idempotency_key: "shared-key",
        enabled: false,
      }),
    ).toEqual(updated);

    const deleted = first.delete("owner-1", created.id, {
      idempotency_key: "shared-key",
    });
    expect(
      second.delete("owner-1", created.id, {
        idempotency_key: "shared-key",
      }),
    ).toEqual(deleted);
    expect(() =>
      second.delete("owner-1", "another", {
        idempotency_key: "shared-key",
      }),
    ).toThrow(/different request/);
  });

  it("generates unique occurrences, suppresses quiet time, and handles DST", () => {
    const schedules = new InvitationScheduleService(
      new Database(":memory:"),
      () => new Date("2026-11-01T07:00:00.000Z"),
      (() => {
        let id = 0;
        return () => `id-${++id}`;
      })(),
    );
    schedules.create("owner-1", {
      idempotency_key: "repeat",
      days_of_week: [0],
      local_time: "01:30",
      timezone: "America/Los_Angeles",
    });
    schedules.create("owner-1", {
      idempotency_key: "quiet",
      days_of_week: [0],
      local_time: "01:30",
      timezone: "America/Los_Angeles",
      quiet_hours: { start: "22:00", end: "07:00" },
    });
    const from = new Date("2026-11-01T07:00:00.000Z");
    const through = new Date("2026-11-01T11:00:00.000Z");
    const first = schedules.generate("owner-1", from, through);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      local_date: "2026-11-01",
      scheduled_local_time: "01:30",
      scheduled_at: "2026-11-01T08:30:00.000Z",
    });
    expect(schedules.generate("owner-1", from, through)).toEqual([]);

    const spring = new InvitationScheduleService(
      new Database(":memory:"),
      () => new Date("2026-03-08T08:00:00.000Z"),
    );
    const spanningSpring = new InvitationScheduleService(
      new Database(":memory:"),
      () => new Date("2026-03-08T05:00:00.000Z"),
    );
    spring.create("owner-1", {
      idempotency_key: "missing",
      days_of_week: [0],
      local_time: "02:30",
      timezone: "America/Los_Angeles",
    });
    expect(
      spring.generate(
        "owner-1",
        new Date("2026-03-08T08:00:00.000Z"),
        new Date("2026-03-08T12:00:00.000Z"),
      ),
    ).toEqual([]);

    spanningSpring.create("owner-1", {
      idempotency_key: "two-days",
      days_of_week: [0, 1],
      local_time: "01:30",
      timezone: "America/New_York",
    });
    expect(
      spanningSpring
        .generate(
          "owner-1",
          new Date("2026-03-08T06:00:00.000Z"),
          new Date("2026-03-09T06:00:00.000Z"),
        )
        .map(({ scheduled_at }) => scheduled_at),
    ).toEqual(["2026-03-08T06:30:00.000Z", "2026-03-09T05:30:00.000Z"]);
  });

  it("uses exact minute boundaries and evaluates every schedule page", () => {
    let id = 0;
    const schedules = new InvitationScheduleService(
      new Database(":memory:"),
      () => new Date("2026-12-10T09:00:30.000Z"),
      () => `schedule-${String(++id).padStart(3, "0")}`,
    );
    for (let index = 0; index < 101; index += 1) {
      schedules.create("owner-1", {
        idempotency_key: `create-${index}`,
        days_of_week: [4],
        local_time: "09:01",
        timezone: "UTC",
      });
    }

    const generated = schedules.generate(
      "owner-1",
      new Date("2026-12-10T09:00:30.000Z"),
      new Date("2026-12-10T09:02:00.000Z"),
    );
    expect(generated).toHaveLength(101);
    expect(
      generated.every(
        ({ scheduled_at }) => scheduled_at === "2026-12-10T09:01:00.000Z",
      ),
    ).toBe(true);

    const late = new InvitationScheduleService(
      new Database(":memory:"),
      () => new Date("2026-12-10T09:01:30.000Z"),
    );
    late.create("owner-1", {
      idempotency_key: "late",
      days_of_week: [4],
      local_time: "09:01",
      timezone: "UTC",
    });
    expect(
      late.generate(
        "owner-1",
        new Date("2026-12-10T09:00:00.000Z"),
        new Date("2026-12-10T09:02:00.000Z"),
      ),
    ).toEqual([]);
  });

  it("persists worker progress, catches up the newest occurrence, and paginates the inbox", () => {
    const database = new Database(":memory:");
    let id = 0;
    const schedules = new InvitationScheduleService(
      database,
      () => new Date("2026-12-09T00:00:00.000Z"),
      () => `worker-${++id}`,
    );
    schedules.create("owner-1", {
      idempotency_key: "daily",
      days_of_week: [2, 3, 4, 5],
      local_time: "02:00",
      timezone: "America/Los_Angeles",
    });

    const first = schedules.evaluate(
      "owner-1",
      new Date("2026-12-10T12:00:00.000Z"),
    );
    expect(first).toHaveLength(1);
    expect(first[0]?.local_date).toBe("2026-12-10");
    expect(
      schedules.evaluate("owner-1", new Date("2026-12-10T13:00:00.000Z")),
    ).toEqual([]);

    const restarted = new InvitationScheduleService(
      database,
      () => new Date("2026-12-11T12:00:00.000Z"),
      () => `restart-${++id}`,
    );
    const next = restarted.evaluate(
      "owner-1",
      new Date("2026-12-11T12:00:00.000Z"),
    );
    expect(next).toHaveLength(1);
    expect(next[0]?.local_date).toBe("2026-12-11");
    expect(restarted.listInvitations("owner-2").items).toEqual([]);
    const page = restarted.listInvitations("owner-1", { limit: 1 });
    expect(page.items).toHaveLength(1);
    expect(page.next_cursor).not.toBeNull();
    expect(
      restarted.listInvitations("owner-1", {
        limit: 1,
        cursor: page.next_cursor ?? undefined,
      }).items,
    ).toHaveLength(1);
    expect(() =>
      restarted.listInvitations("owner-1", { cursor: "malformed" }),
    ).toThrow(DomainError);
  });

  it("survives reopen and collapses concurrent worker evaluation", async () => {
    const directory = mkdtempSync(join(tmpdir(), "love-goblin-invitations-"));
    const filename = join(directory, "invitations.sqlite");
    const firstDatabase = new Database(filename);
    const first = new InvitationScheduleService(
      firstDatabase,
      () => new Date("2026-12-10T10:00:00.000Z"),
      () => "schedule-or-invitation-1",
    );
    try {
      first.create("owner-1", {
        idempotency_key: "create",
        days_of_week: [4],
        local_time: "03:00",
        timezone: "America/Los_Angeles",
      });
      const secondDatabase = new Database(filename);
      const second = new InvitationScheduleService(
        secondDatabase,
        () => new Date("2026-12-10T10:00:00.000Z"),
        () => "invitation-2",
      );
      try {
        const results = await Promise.all([
          Promise.resolve().then(() =>
            first.evaluate("owner-1", new Date("2026-12-10T12:00:00.000Z")),
          ),
          Promise.resolve().then(() =>
            second.evaluate("owner-1", new Date("2026-12-10T12:00:00.000Z")),
          ),
        ]);
        expect(results.flat()).toHaveLength(1);
        expect(second.listInvitations("owner-1").items).toHaveLength(1);
      } finally {
        secondDatabase.close();
      }
      firstDatabase.close();

      const reopenedDatabase = new Database(filename);
      const reopened = new InvitationScheduleService(reopenedDatabase);
      expect(reopened.list("owner-1").items).toHaveLength(1);
      expect(reopened.listInvitations("owner-1").items).toHaveLength(1);
      expect(
        reopened.evaluate("owner-1", new Date("2026-12-10T12:30:00.000Z")),
      ).toEqual([]);
      reopenedDatabase.close();
    } finally {
      if (firstDatabase.open) firstDatabase.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps invitation history when paused and creates no sessions or contacts", () => {
    const database = new Database(":memory:");
    let id = 0;
    const schedules = new InvitationScheduleService(
      database,
      () => new Date("2026-12-10T10:00:00.000Z"),
      () => `history-${++id}`,
    );
    const schedule = schedules.create("owner-1", {
      idempotency_key: "create",
      days_of_week: [4],
      local_time: "03:00",
      timezone: "America/Los_Angeles",
    });
    expect(
      schedules.evaluate("owner-1", new Date("2026-12-10T12:00:00.000Z")),
    ).toHaveLength(1);
    schedules.update("owner-1", schedule.id, {
      idempotency_key: "pause",
      enabled: false,
    });
    expect(
      schedules.evaluate("owner-1", new Date("2026-12-11T12:00:00.000Z")),
    ).toEqual([]);
    expect(schedules.listInvitations("owner-1").items).toHaveLength(1);
    expect(
      database
        .prepare("SELECT COUNT(*) AS count FROM conversation_sessions")
        .get(),
    ).toEqual({ count: 0 });
    expect(
      database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%contact%'",
        )
        .all(),
    ).toEqual([]);
  });
});
