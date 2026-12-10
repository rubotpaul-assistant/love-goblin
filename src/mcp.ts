import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type Database from "better-sqlite3";
import { z } from "zod";

import {
  CardService,
  ConversationSessionService,
  DeckService,
  InvitationScheduleService,
  openDatabase,
  OwnerDataService,
  SavedMemoryService,
} from "./database";
import {
  addSessionCardSchema,
  cardListQuerySchema,
  createCardSchema,
  createDeckSchema,
  createSessionSchema,
  deckListQuerySchema,
  DomainError,
  drawCardSchema,
  favoriteCardSchema,
  skipCardSchema,
  sessionListQuerySchema,
  deleteMemorySchema,
  listMemoriesSchema,
  saveMemorySchema,
  updateCardSchema,
  updateDeckSchema,
  updateSessionSchema,
  updateMemorySchema,
  createInvitationScheduleSchema,
  deleteInvitationScheduleSchema,
  invitationListQuerySchema,
  invitationScheduleListQuerySchema,
  updateInvitationScheduleSchema,
  deleteAllDataSchema,
  exportDataSchema,
} from "./domain";

const envelopeSchema = z.object({ ok: z.boolean() }).loose();
const idSchema = z.object({ id: z.string().trim().min(1) }).strict();

const readAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const writeAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const destructiveAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

type Envelope =
  | { ok: true; data: unknown }
  | {
      ok: false;
      error: { code: string; message: string; field: string | null };
    };

function result(envelope: Envelope) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(envelope) }],
    structuredContent: envelope,
    isError: !envelope.ok,
  };
}

function invoke(operation: () => unknown) {
  try {
    return result({ ok: true, data: operation() });
  } catch (error) {
    if (error instanceof DomainError) {
      return result({
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          field: error.field ?? null,
        },
      });
    }
    throw error;
  }
}

function normalizeBoundaryValidation(
  resultValue: CallToolResult,
): CallToolResult {
  const text = resultValue.content.find(
    (
      item,
    ): item is Extract<
      (typeof resultValue.content)[number],
      { type: "text" }
    > => item.type === "text",
  )?.text;
  if (
    !resultValue.isError ||
    resultValue.structuredContent !== undefined ||
    !text?.includes("Input validation error:")
  ) {
    return resultValue;
  }
  return result({
    ok: false,
    error: {
      code: "VALIDATION_ERROR",
      message: "The tool arguments are invalid.",
      field: null,
    },
  });
}

function normalizeToolBoundaryErrors(server: McpServer): void {
  const protocol = server.server;
  const setRequestHandler = protocol.setRequestHandler.bind(protocol);
  protocol.setRequestHandler = ((schema, handler) =>
    setRequestHandler(schema, async (request, extra) => {
      const response = await handler(request, extra);
      if (
        request.method === "tools/call" &&
        typeof response === "object" &&
        response !== null &&
        "content" in response
      ) {
        return normalizeBoundaryValidation(response as CallToolResult);
      }
      return response;
    })) as typeof protocol.setRequestHandler;
}

/** Build the MCP server for one locally configured owner. */
export function createMcpServer(
  database: Database.Database,
  ownerId: string,
  artifactDirectory = "love-goblin-exports",
): McpServer {
  const server = new McpServer({ name: "love-goblin", version: "0.1.0" });
  const decks = new DeckService(database);
  const cards = new CardService(database);
  const sessions = new ConversationSessionService(database);
  const memories = new SavedMemoryService(database);
  const invitations = new InvitationScheduleService(database);
  const ownerData = new OwnerDataService(database, artifactDirectory);
  normalizeToolBoundaryErrors(server);

  server.registerTool(
    "love_list_decks",
    {
      description:
        "List active custom decks, or request the authoritative Warmly catalog when configured.",
      inputSchema: deckListQuerySchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    (input) => invoke(() => decks.list(ownerId, input)),
  );

  server.registerTool(
    "love_create_deck",
    {
      description: "Create a writable custom conversation-card deck.",
      inputSchema: createDeckSchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    (input) => invoke(() => decks.create(ownerId, input)),
  );

  server.registerTool(
    "love_update_deck",
    {
      description: "Update a writable custom conversation-card deck.",
      inputSchema: z
        .object({ id: z.string().trim().min(1), patch: updateDeckSchema })
        .strict(),
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ id, patch }) => invoke(() => decks.update(ownerId, id, patch)),
  );

  server.registerTool(
    "love_archive_deck",
    {
      description: "Archive a writable custom deck while retaining history.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ id }) => invoke(() => decks.archive(ownerId, id)),
  );

  server.registerTool(
    "love_delete_deck",
    {
      description: "Delete a writable custom deck and its owned custom cards.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: destructiveAnnotations,
    },
    ({ id }) => invoke(() => decks.delete(ownerId, id)),
  );

  server.registerTool(
    "love_list_cards",
    {
      description:
        "List locally available cards with deterministic pagination.",
      inputSchema: cardListQuerySchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    (input) => invoke(() => cards.list(ownerId, input)),
  );

  server.registerTool(
    "love_get_card",
    {
      description: "Get one locally available card by stable ID.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    ({ id }) => invoke(() => cards.get(ownerId, id)),
  );

  server.registerTool(
    "love_create_card",
    {
      description: "Create a card in an active custom deck.",
      inputSchema: createCardSchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    (input) => invoke(() => cards.create(ownerId, input)),
  );

  server.registerTool(
    "love_update_card",
    {
      description: "Update a writable custom card.",
      inputSchema: z
        .object({ id: z.string().trim().min(1), patch: updateCardSchema })
        .strict(),
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ id, patch }) => invoke(() => cards.update(ownerId, id, patch)),
  );

  server.registerTool(
    "love_archive_card",
    {
      description:
        "Archive a custom card while retaining historical snapshots.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ id }) => invoke(() => cards.archive(ownerId, id)),
  );

  server.registerTool(
    "love_delete_card",
    {
      description:
        "Delete a writable custom card and its dependent local data.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: destructiveAnnotations,
    },
    ({ id }) => invoke(() => cards.delete(ownerId, id)),
  );

  server.registerTool(
    "love_draw_card",
    {
      description: "Draw and persist one card matching every selected filter.",
      inputSchema: drawCardSchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    (input) => invoke(() => cards.draw(ownerId, input)),
  );

  server.registerTool(
    "love_skip_card",
    {
      description: "Mark an unhandled draw as skipped without penalty.",
      inputSchema: skipCardSchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    (input) => invoke(() => cards.skip(ownerId, input)),
  );

  server.registerTool(
    "love_favorite_card",
    {
      description: "Explicitly set or unset a card favorite.",
      inputSchema: favoriteCardSchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    (input) => invoke(() => cards.setFavorite(ownerId, input)),
  );

  server.registerTool(
    "love_list_favorites",
    {
      description: "List the configured owner's current card favorites.",
      inputSchema: z.object({}).strict(),
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    () =>
      invoke(() => ({
        items: cards.listFavorites(ownerId),
        next_cursor: null,
      })),
  );

  server.registerTool(
    "love_create_session",
    {
      description: "Start a private local conversation session.",
      inputSchema: createSessionSchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    (input) => invoke(() => sessions.create(ownerId, input)),
  );

  server.registerTool(
    "love_list_sessions",
    {
      description: "List the configured owner's conversation sessions.",
      inputSchema: sessionListQuerySchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    (input) => invoke(() => sessions.list(ownerId, input)),
  );

  server.registerTool(
    "love_get_session",
    {
      description: "Get one private conversation session.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    ({ id }) => invoke(() => sessions.get(ownerId, id)),
  );

  server.registerTool(
    "love_update_session",
    {
      description: "Update an active conversation session.",
      inputSchema: z
        .object({ id: z.string().trim().min(1), patch: updateSessionSchema })
        .strict(),
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ id, patch }) => invoke(() => sessions.update(ownerId, id, patch)),
  );

  server.registerTool(
    "love_complete_session",
    {
      description: "Complete an active conversation session.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ id }) => invoke(() => sessions.complete(ownerId, id)),
  );

  server.registerTool(
    "love_delete_session",
    {
      description: "Delete a session and its private dependent data.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: destructiveAnnotations,
    },
    ({ id }) => invoke(() => sessions.delete(ownerId, id)),
  );

  server.registerTool(
    "love_draw_session_card",
    {
      description: "Draw or reuse the current unhandled session card.",
      inputSchema: drawCardSchema.extend({ session_id: z.string().min(1) }),
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ session_id, ...input }) =>
      invoke(() => sessions.draw(ownerId, session_id, input)),
  );

  server.registerTool(
    "love_skip_session_card",
    {
      description: "Skip the current unhandled card in a session.",
      inputSchema: skipCardSchema.extend({ session_id: z.string().min(1) }),
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ session_id, ...input }) =>
      invoke(() => sessions.skipDraw(ownerId, session_id, input)),
  );

  server.registerTool(
    "love_add_session_card",
    {
      description: "Add a card snapshot to an active session.",
      inputSchema: addSessionCardSchema.safeExtend({
        session_id: z.string().min(1),
      }),
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ session_id, ...input }) =>
      invoke(() => sessions.addCard(ownerId, session_id, input)),
  );

  server.registerTool(
    "love_list_session_cards",
    {
      description: "List immutable card snapshots added to a session.",
      inputSchema: z.object({ session_id: z.string().min(1) }).strict(),
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    ({ session_id }) =>
      invoke(() => ({
        items: sessions.listCards(ownerId, session_id),
        next_cursor: null,
      })),
  );

  server.registerTool(
    "love_get_shared_session_materials",
    {
      description: "Get a privacy-safe projection of session materials.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    ({ id }) => invoke(() => sessions.sharedMaterials(ownerId, id)),
  );

  server.registerTool(
    "love_save_memory",
    {
      description: "Save an explicitly confirmed private local memory.",
      inputSchema: saveMemorySchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    (input) => invoke(() => memories.create(ownerId, input)),
  );

  server.registerTool(
    "love_list_memories",
    {
      description: "List the configured owner's private saved memories.",
      inputSchema: listMemoriesSchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    (input) => invoke(() => memories.list(ownerId, input)),
  );

  server.registerTool(
    "love_get_memory",
    {
      description: "Get one private saved memory by stable ID.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    ({ id }) => invoke(() => memories.get(ownerId, id)),
  );

  server.registerTool(
    "love_update_memory",
    {
      description:
        "Update a saved memory with renewed confirmation when required.",
      inputSchema: z
        .object({ id: z.string().trim().min(1), patch: updateMemorySchema })
        .strict(),
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ id, patch }) => invoke(() => memories.update(ownerId, id, patch)),
  );

  server.registerTool(
    "love_delete_memory",
    {
      description: "Delete one private saved memory.",
      inputSchema: deleteMemorySchema.extend({ id: z.string().trim().min(1) }),
      outputSchema: envelopeSchema,
      annotations: destructiveAnnotations,
    },
    ({ id, ...input }) => invoke(() => memories.delete(ownerId, id, input)),
  );

  server.registerTool(
    "love_create_invitation_schedule",
    {
      description: "Create a persisted local invitation schedule.",
      inputSchema: createInvitationScheduleSchema,
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    (input) => invoke(() => invitations.create(ownerId, input)),
  );

  server.registerTool(
    "love_list_invitation_schedules",
    {
      description: "List the configured owner's invitation schedules.",
      inputSchema: invitationScheduleListQuerySchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    (input) => invoke(() => invitations.list(ownerId, input)),
  );

  server.registerTool(
    "love_get_invitation_schedule",
    {
      description: "Get one local invitation schedule by stable ID.",
      inputSchema: idSchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    ({ id }) => invoke(() => invitations.get(ownerId, id)),
  );

  server.registerTool(
    "love_update_invitation_schedule",
    {
      description: "Update, pause, or resume an invitation schedule.",
      inputSchema: z
        .object({
          id: z.string().trim().min(1),
          patch: updateInvitationScheduleSchema,
        })
        .strict(),
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ id, patch }) => invoke(() => invitations.update(ownerId, id, patch)),
  );

  server.registerTool(
    "love_delete_invitation_schedule",
    {
      description: "Delete a local invitation schedule.",
      inputSchema: deleteInvitationScheduleSchema.extend({
        id: z.string().trim().min(1),
      }),
      outputSchema: envelopeSchema,
      annotations: destructiveAnnotations,
    },
    ({ id, ...input }) => invoke(() => invitations.delete(ownerId, id, input)),
  );

  server.registerTool(
    "love_evaluate_invitation_schedules",
    {
      description:
        "Evaluate due local invitation schedules and persist eligible inbox invitations.",
      inputSchema: z
        .object({
          through: z.iso.datetime({ offset: true }).optional(),
        })
        .strict(),
      outputSchema: envelopeSchema,
      annotations: writeAnnotations,
    },
    ({ through }) =>
      invoke(() =>
        invitations.evaluate(
          ownerId,
          through === undefined ? undefined : new Date(through),
        ),
      ),
  );

  server.registerTool(
    "love_list_invitations",
    {
      description: "List persisted invitations in the local inbox.",
      inputSchema: invitationListQuerySchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    (input) => invoke(() => invitations.listInvitations(ownerId, input)),
  );

  server.registerTool(
    "love_export_data",
    {
      description:
        "Export all local data for the configured owner to a private JSON or CSV artifact.",
      inputSchema: exportDataSchema,
      outputSchema: envelopeSchema,
      annotations: readAnnotations,
    },
    (input) => invoke(() => ownerData.export(ownerId, input)),
  );

  server.registerTool(
    "love_delete_all_data",
    {
      description:
        "Permanently delete all local data for the configured owner after exact confirmation.",
      inputSchema: deleteAllDataSchema,
      outputSchema: envelopeSchema,
      annotations: destructiveAnnotations,
    },
    (input) => invoke(() => ownerData.deleteAll(ownerId, input)),
  );

  return server;
}

/** Resolve local-only MCP identity and storage configuration. */
export function mcpConfiguration(env: NodeJS.ProcessEnv): {
  databasePath: string;
  ownerId: string;
  artifactDirectory: string;
} {
  return {
    databasePath: env.LOVE_GOBLIN_DATABASE ?? "love-goblin.sqlite",
    ownerId: env.LOVE_GOBLIN_OWNER_ID ?? "local-owner",
    artifactDirectory:
      env.LOVE_GOBLIN_EXPORT_DIRECTORY ?? "love-goblin-exports",
  };
}

/** Run the configured MCP server over the official stdio transport. */
export async function runMcpServer(): Promise<void> {
  const configuration = mcpConfiguration(process.env);
  const database = openDatabase(configuration.databasePath);
  await createMcpServer(
    database,
    configuration.ownerId,
    configuration.artifactDirectory,
  ).connect(new StdioServerTransport());
}
