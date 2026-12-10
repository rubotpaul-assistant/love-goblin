import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createMcpServer, mcpConfiguration, openDatabase } from "../src";

describe("MCP adapter", () => {
  const close: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await Promise.all(close.splice(0).map((callback) => callback()));
  });

  async function connect() {
    const database = openDatabase(":memory:");
    const artifactDirectory = mkdtempSync(join(tmpdir(), "love-mcp-export-"));
    const server = createMcpServer(database, "owner-1", artifactDirectory);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
    close.push(async () => {
      await client.close();
      await server.close();
      database.close();
      rmSync(artifactDirectory, { recursive: true, force: true });
    });
    return client;
  }

  it("resolves configured and local-default storage identity", () => {
    expect(mcpConfiguration({})).toEqual({
      databasePath: "love-goblin.sqlite",
      ownerId: "local-owner",
      artifactDirectory: "love-goblin-exports",
    });
    expect(
      mcpConfiguration({
        LOVE_GOBLIN_DATABASE: "/tmp/love.sqlite",
        LOVE_GOBLIN_OWNER_ID: "configured-owner",
        LOVE_GOBLIN_EXPORT_DIRECTORY: "/tmp/love-exports",
      }),
    ).toEqual({
      databasePath: "/tmp/love.sqlite",
      ownerId: "configured-owner",
      artifactDirectory: "/tmp/love-exports",
    });
  });

  it("discovers annotated tools and calls read/write paths", async () => {
    const client = await connect();
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toEqual([
      "love_list_decks",
      "love_create_deck",
      "love_update_deck",
      "love_archive_deck",
      "love_delete_deck",
      "love_list_cards",
      "love_get_card",
      "love_create_card",
      "love_update_card",
      "love_archive_card",
      "love_delete_card",
      "love_draw_card",
      "love_skip_card",
      "love_favorite_card",
      "love_list_favorites",
      "love_create_session",
      "love_list_sessions",
      "love_get_session",
      "love_update_session",
      "love_complete_session",
      "love_delete_session",
      "love_draw_session_card",
      "love_skip_session_card",
      "love_add_session_card",
      "love_list_session_cards",
      "love_get_shared_session_materials",
      "love_save_memory",
      "love_list_memories",
      "love_get_memory",
      "love_update_memory",
      "love_delete_memory",
      "love_create_invitation_schedule",
      "love_list_invitation_schedules",
      "love_get_invitation_schedule",
      "love_update_invitation_schedule",
      "love_delete_invitation_schedule",
      "love_evaluate_invitation_schedules",
      "love_list_invitations",
      "love_export_data",
      "love_delete_all_data",
    ]);
    expect(tools.tools[0]?.annotations?.readOnlyHint).toBe(true);
    expect(tools.tools[1]?.annotations?.readOnlyHint).toBe(false);
    expect(tools.tools[4]?.annotations?.destructiveHint).toBe(true);
    expect(tools.tools[5]?.annotations?.readOnlyHint).toBe(true);

    const created = await client.callTool({
      name: "love_create_deck",
      arguments: {
        name: "Us",
        description: null,
        catalog_origin: "custom",
        access_scope: "private",
      },
    });
    expect(created).toMatchObject({
      structuredContent: {
        ok: true,
        data: { name: "Us", owner_id: "owner-1" },
      },
    });
    const deckId = (created.structuredContent as { data: { id: string } }).data
      .id;

    await client.callTool({
      name: "love_create_deck",
      arguments: {
        name: "More of Us",
        description: null,
        catalog_origin: "custom",
        access_scope: "private",
      },
    });
    const firstDeckPage = await client.callTool({
      name: "love_list_decks",
      arguments: { limit: 1 },
    });
    expect(firstDeckPage).toMatchObject({
      structuredContent: {
        ok: true,
        data: { items: [{ id: deckId, owner_id: "owner-1" }] },
      },
    });
    const deckCursor = (
      firstDeckPage.structuredContent as { data: { next_cursor: string } }
    ).data.next_cursor;
    await expect(
      client.callTool({
        name: "love_list_decks",
        arguments: { limit: 1, cursor: deckCursor },
      }),
    ).resolves.toMatchObject({
      structuredContent: {
        ok: true,
        data: { items: [{ name: "More of Us" }], next_cursor: null },
      },
    });
    await expect(
      client.callTool({
        name: "love_list_decks",
        arguments: { catalog_origin: "warmly" },
      }),
    ).resolves.toMatchObject({
      isError: true,
      structuredContent: {
        ok: false,
        error: { code: "INTEGRATION_UNAVAILABLE", field: "catalog_origin" },
      },
    });

    const card = await client.callTool({
      name: "love_create_card",
      arguments: {
        deck_id: deckId,
        question: "What made you smile today?",
        depth: "light",
        topics: ["joy"],
        relationship_contexts: ["partners"],
        estimated_minutes: 5,
        origin: "custom",
      },
    });
    const cardId = (card.structuredContent as { data: { id: string } }).data.id;

    const draw = await client.callTool({
      name: "love_draw_card",
      arguments: {
        deck_id: deckId,
        include_topics: [],
        exclude_topics: [],
        idempotency_key: "draw-1",
      },
    });
    const drawId = (
      draw.structuredContent as { data: { draw: { id: string } } }
    ).data.draw.id;
    await expect(
      client.callTool({
        name: "love_skip_card",
        arguments: { draw_id: drawId, idempotency_key: "skip-1" },
      }),
    ).resolves.toMatchObject({ structuredContent: { ok: true } });

    await client.callTool({
      name: "love_favorite_card",
      arguments: {
        card_id: cardId,
        favorite: true,
        idempotency_key: "favorite-1",
      },
    });
    await expect(
      client.callTool({ name: "love_list_favorites", arguments: {} }),
    ).resolves.toMatchObject({
      structuredContent: { data: { items: [{ card_id: cardId }] } },
    });

    const cards = await client.callTool({
      name: "love_list_cards",
      arguments: {},
    });
    expect(cards.structuredContent).toEqual({
      ok: true,
      data: {
        items: [expect.objectContaining({ id: cardId, owner_id: "owner-1" })],
        next_cursor: null,
      },
    });

    const createdSession = await client.callTool({
      name: "love_create_session",
      arguments: {
        effective_at: "2026-12-10T09:00:00-08:00",
        timezone: "America/Los_Angeles",
        participant_labels: ["Partner"],
        private_reflection: "Keep this private",
      },
    });
    const sessionId = (
      createdSession.structuredContent as { data: { id: string } }
    ).data.id;
    await expect(
      client.callTool({
        name: "love_update_session",
        arguments: {
          id: sessionId,
          patch: { participant_labels: ["Partner", "Me"] },
        },
      }),
    ).resolves.toMatchObject({
      structuredContent: { ok: true, data: { owner_id: "owner-1" } },
    });
    await expect(
      client.callTool({
        name: "love_list_sessions",
        arguments: { status: "active" },
      }),
    ).resolves.toMatchObject({
      structuredContent: { data: { items: [{ id: sessionId }] } },
    });

    const sessionDraw = await client.callTool({
      name: "love_draw_session_card",
      arguments: {
        session_id: sessionId,
        deck_id: deckId,
        include_topics: [],
        exclude_topics: [],
        idempotency_key: "session-draw-1",
      },
    });
    const sessionDrawId = (
      sessionDraw.structuredContent as { data: { draw: { id: string } } }
    ).data.draw.id;
    await client.callTool({
      name: "love_add_session_card",
      arguments: {
        session_id: sessionId,
        draw_id: sessionDrawId,
        idempotency_key: "session-add-1",
      },
    });
    await expect(
      client.callTool({
        name: "love_list_session_cards",
        arguments: { session_id: sessionId },
      }),
    ).resolves.toMatchObject({
      structuredContent: {
        data: { items: [{ card_id: cardId }], next_cursor: null },
      },
    });
    await expect(
      client.callTool({
        name: "love_get_shared_session_materials",
        arguments: { id: sessionId },
      }),
    ).resolves.toMatchObject({
      structuredContent: {
        data: { id: sessionId, cards: [{ card_id: cardId }] },
      },
    });
    const shared = await client.callTool({
      name: "love_get_shared_session_materials",
      arguments: { id: sessionId },
    });
    expect(JSON.stringify(shared.structuredContent)).not.toContain(
      "Keep this private",
    );
    const savedMemory = await client.callTool({
      name: "love_save_memory",
      arguments: {
        idempotency_key: "memory-create-1",
        session_id: sessionId,
        subject_label: "Partner",
        supplied_by_label: "Partner",
        content: "Prefers quiet mornings",
        sensitivity: "private",
        consent_note: "Explicitly confirmed",
        confirmed: true,
      },
    });
    const memoryId = (savedMemory.structuredContent as { data: { id: string } })
      .data.id;
    await expect(
      client.callTool({
        name: "love_update_memory",
        arguments: {
          id: memoryId,
          patch: {
            idempotency_key: "memory-update-1",
            content: "Prefers peaceful mornings",
            confirmed: true,
          },
        },
      }),
    ).resolves.toMatchObject({
      structuredContent: {
        data: { id: memoryId, content: "Prefers peaceful mornings" },
      },
    });
    await expect(
      client.callTool({
        name: "love_list_memories",
        arguments: { subject_label: "Partner" },
      }),
    ).resolves.toMatchObject({
      structuredContent: { data: { items: [{ id: memoryId }] } },
    });
    await expect(
      client.callTool({ name: "love_get_memory", arguments: { id: memoryId } }),
    ).resolves.toMatchObject({
      structuredContent: { data: { owner_id: "owner-1" } },
    });
    const unconfirmedMemory = await client.callTool({
      name: "love_save_memory",
      arguments: {
        idempotency_key: "memory-invalid-1",
        content: "Must not save",
        sensitivity: "sensitive",
        confirmed: false,
      },
    });
    expect(unconfirmedMemory).toMatchObject({ isError: true });
    await expect(
      client.callTool({
        name: "love_delete_memory",
        arguments: { id: memoryId, idempotency_key: "memory-delete-1" },
      }),
    ).resolves.toMatchObject({
      structuredContent: { data: { id: memoryId, deleted: true } },
    });
    await expect(
      client.callTool({
        name: "love_complete_session",
        arguments: { id: sessionId },
      }),
    ).resolves.toMatchObject({
      structuredContent: { data: { status: "completed" } },
    });
    await expect(
      client.callTool({
        name: "love_delete_session",
        arguments: { id: sessionId },
      }),
    ).resolves.toMatchObject({
      structuredContent: { data: { id: sessionId, deleted: true } },
    });

    const createdSchedule = await client.callTool({
      name: "love_create_invitation_schedule",
      arguments: {
        idempotency_key: "schedule-create-1",
        days_of_week: [1, 3, 5],
        local_time: "09:30",
        timezone: "America/Los_Angeles",
        enabled: true,
        quiet_hours: null,
      },
    });
    const scheduleId = (
      createdSchedule.structuredContent as { data: { id: string } }
    ).data.id;
    await expect(
      client.callTool({
        name: "love_update_invitation_schedule",
        arguments: {
          id: scheduleId,
          patch: { idempotency_key: "schedule-update-1", enabled: false },
        },
      }),
    ).resolves.toMatchObject({
      structuredContent: { data: { id: scheduleId, enabled: false } },
    });
    await expect(
      client.callTool({
        name: "love_list_invitation_schedules",
        arguments: { enabled: false },
      }),
    ).resolves.toMatchObject({
      structuredContent: { data: { items: [{ id: scheduleId }] } },
    });
    await expect(
      client.callTool({
        name: "love_get_invitation_schedule",
        arguments: { id: scheduleId },
      }),
    ).resolves.toMatchObject({
      structuredContent: { data: { owner_id: "owner-1" } },
    });
    await expect(
      client.callTool({ name: "love_list_invitations", arguments: {} }),
    ).resolves.toMatchObject({
      structuredContent: { data: { items: [], next_cursor: null } },
    });

    const dueSchedule = await client.callTool({
      name: "love_create_invitation_schedule",
      arguments: {
        idempotency_key: "schedule-due-1",
        days_of_week: [5],
        local_time: "09:30",
        timezone: "America/Los_Angeles",
        enabled: true,
        quiet_hours: null,
      },
    });
    const dueScheduleId = (
      dueSchedule.structuredContent as { data: { id: string } }
    ).data.id;
    await expect(
      client.callTool({
        name: "love_evaluate_invitation_schedules",
        arguments: { through: "2026-12-11T18:00:00.000Z" },
      }),
    ).resolves.toMatchObject({
      structuredContent: {
        ok: true,
        data: [{ schedule_id: dueScheduleId }],
      },
    });
    await expect(
      client.callTool({ name: "love_list_invitations", arguments: {} }),
    ).resolves.toMatchObject({
      structuredContent: {
        data: { items: [{ schedule_id: dueScheduleId }], next_cursor: null },
      },
    });
    await expect(
      client.callTool({
        name: "love_delete_invitation_schedule",
        arguments: {
          id: scheduleId,
          idempotency_key: "schedule-delete-1",
        },
      }),
    ).resolves.toMatchObject({
      structuredContent: { data: { id: scheduleId, deleted: true } },
    });

    const exported = await client.callTool({
      name: "love_export_data",
      arguments: { format: "json" },
    });
    const artifactPath = (
      exported.structuredContent as { data: { artifact_path: string } }
    ).data.artifact_path;
    expect(statSync(artifactPath).mode & 0o777).toBe(0o600);

    const invalidDeletion = await client.callTool({
      name: "love_delete_all_data",
      arguments: {
        confirmation: "DELETE EVERYTHING",
        idempotency_key: "delete-all-invalid",
      },
    });
    expect(invalidDeletion).toMatchObject({ isError: true });
    await expect(
      client.callTool({
        name: "love_delete_all_data",
        arguments: {
          confirmation: "DELETE_ALL_USER_DATA",
          idempotency_key: "delete-all-1",
        },
      }),
    ).resolves.toMatchObject({
      structuredContent: {
        data: { deleted: true, owner_id: "owner-1" },
      },
    });
    await expect(
      client.callTool({ name: "love_list_decks", arguments: {} }),
    ).resolves.toMatchObject({
      structuredContent: { data: { items: [] } },
    });

    const boundaryValidation = await client.callTool({
      name: "love_create_card",
      arguments: { deck_id: "missing-required-fields" },
    });
    expect(boundaryValidation).toEqual({
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "The tool arguments are invalid.",
              field: null,
            },
          }),
        },
      ],
      structuredContent: {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "The tool arguments are invalid.",
          field: null,
        },
      },
      isError: true,
    });

    const invalid = await client.callTool({
      name: "love_create_card",
      arguments: {
        deck_id: "missing-deck",
        question: "A valid question",
        depth: "light",
        topics: ["joy"],
        relationship_contexts: ["partners"],
        estimated_minutes: 5,
        origin: "custom",
      },
    });
    expect(invalid).toMatchObject({
      isError: true,
      structuredContent: {
        ok: false,
        error: { code: "NOT_FOUND", field: null },
      },
    });
  });
});
