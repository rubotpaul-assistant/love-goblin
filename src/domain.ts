import { z } from "zod";

export const catalogOrigins = ["custom", "warmly"] as const;
export const accessScopes = ["private", "shared"] as const;

export const createDeckSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).nullable(),
    catalog_origin: z.enum(catalogOrigins),
    access_scope: z.enum(accessScopes),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.catalog_origin !== "custom") {
      context.addIssue({
        code: "custom",
        message: "Only custom decks can be created locally",
        path: ["catalog_origin"],
      });
    }
  });

export const updateDeckSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    access_scope: z.enum(accessScopes).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    for (const [field, fieldValue] of Object.entries(value)) {
      if (fieldValue === undefined) {
        context.addIssue({
          code: "custom",
          message: "Patch fields cannot be undefined",
          path: [field],
        });
      }
    }
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "Patch must contain a field",
  );

export type CreateDeckInput = z.infer<typeof createDeckSchema>;
export type UpdateDeckInput = z.infer<typeof updateDeckSchema>;

export const deckListQuerySchema = z
  .object({
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).optional(),
    catalog_origin: z.enum(catalogOrigins).default("custom"),
  })
  .strict();

export type DeckListQuery = z.input<typeof deckListQuerySchema>;

const metadataValue = z.string().trim().min(1).max(120);

export const cardListQuerySchema = z
  .object({
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).optional(),
    deck_id: z.string().trim().min(1).optional(),
    relationship_context: metadataValue.optional(),
    depth: metadataValue.optional(),
    max_estimated_minutes: z.number().int().positive().max(1440).optional(),
    include_topics: z.array(metadataValue).max(100).default([]),
    exclude_topics: z.array(metadataValue).max(100).default([]),
  })
  .strict();

export type CardListQuery = z.input<typeof cardListQuerySchema>;

export const drawCardSchema = cardListQuerySchema
  .omit({ limit: true, cursor: true })
  .extend({ idempotency_key: z.string().trim().min(1).max(200) })
  .strict();

export type DrawCardInput = z.input<typeof drawCardSchema>;

export const skipCardSchema = z
  .object({
    draw_id: z.string().trim().min(1),
    idempotency_key: z.string().trim().min(1).max(200),
  })
  .strict();

export type SkipCardInput = z.infer<typeof skipCardSchema>;

export const favoriteCardSchema = z
  .object({
    card_id: z.string().trim().min(1),
    favorite: z.boolean(),
    idempotency_key: z.string().trim().min(1).max(200),
  })
  .strict();

export type FavoriteCardInput = z.infer<typeof favoriteCardSchema>;

const offsetTimestampPattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const offsetTimestamp = z.string().refine((value) => {
  const match = offsetTimestampPattern.exec(value);
  if (!match || Number.isNaN(Date.parse(value))) return false;
  const [, year, month, day, hour, minute, second = "0"] = match;
  const calendarDate = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day)),
  );
  return (
    calendarDate.getUTCFullYear() === Number(year) &&
    calendarDate.getUTCMonth() === Number(month) - 1 &&
    calendarDate.getUTCDate() === Number(day) &&
    Number(hour) <= 23 &&
    Number(minute) <= 59 &&
    Number(second) <= 59
  );
}, "Effective time must be a valid offset-bearing timestamp");
const ianaTimezone = z.string().refine((value) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value.includes("/") || value === "UTC";
  } catch {
    return false;
  }
}, "Timezone must be a valid IANA timezone");

export const createSessionSchema = z
  .object({
    effective_at: offsetTimestamp,
    timezone: ianaTimezone,
    participant_labels: z
      .array(z.string().trim().min(1).max(120))
      .max(20)
      .default([]),
    private_reflection: z.string().trim().max(10000).nullable().default(null),
  })
  .strict();

export const updateSessionSchema = z
  .object({
    effective_at: offsetTimestamp.optional(),
    timezone: ianaTimezone.optional(),
    participant_labels: z
      .array(z.string().trim().min(1).max(120))
      .max(20)
      .optional(),
    private_reflection: z.string().trim().max(10000).nullable().optional(),
  })
  .strict()
  .refine(
    (value) => Object.values(value).every((field) => field !== undefined),
    "Patch fields cannot be undefined",
  )
  .refine(
    (value) => Object.keys(value).length > 0,
    "Patch must contain a field",
  );

export type CreateSessionInput = z.infer<typeof createSessionSchema>;

export const sessionListQuerySchema = z
  .object({
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).optional(),
    status: z.enum(["active", "completed"]).optional(),
  })
  .strict();

export type SessionListQuery = z.input<typeof sessionListQuerySchema>;

export const addSessionCardSchema = z
  .object({
    draw_id: z.string().trim().min(1).optional(),
    card_id: z.string().trim().min(1).optional(),
    idempotency_key: z.string().trim().min(1).max(200),
  })
  .strict()
  .refine((value) => Boolean(value.draw_id) !== Boolean(value.card_id), {
    message: "Provide exactly one of draw_id or card_id",
  });

export type AddSessionCardInput = z.infer<typeof addSessionCardSchema>;

export interface ConversationSession extends CreateSessionInput {
  id: string;
  owner_id: string;
  status: "active" | "completed";
  created_at: string;
  updated_at: string;
}

export interface SessionCard {
  id: string;
  owner_id: string;
  session_id: string;
  card_id: string;
  draw_id: string | null;
  card_snapshot: Card;
  added_at: string;
}

export interface SharedSessionMaterials {
  id: string;
  effective_at: string;
  timezone: string;
  participant_labels: string[];
  status: "active" | "completed";
  cards: Array<
    Omit<SessionCard, "owner_id" | "card_snapshot"> & {
      card_snapshot: Omit<Card, "owner_id">;
    }
  >;
}

export const memorySensitivities = ["private", "sensitive"] as const;

export const saveMemorySchema = z
  .object({
    idempotency_key: z.string().trim().min(1).max(200),
    session_id: z.string().trim().min(1).nullable().default(null),
    subject_label: z.string().trim().min(1).max(120).nullable().default(null),
    supplied_by_label: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .nullable()
      .default(null),
    content: z.string().trim().min(1).max(10000),
    sensitivity: z.enum(memorySensitivities),
    consent_note: z.string().trim().max(2000).nullable().default(null),
    confirmed: z.literal(true),
  })
  .strict();

export const updateMemorySchema = z
  .object({
    idempotency_key: z.string().trim().min(1).max(200),
    session_id: z.string().trim().min(1).nullable().optional(),
    subject_label: z.string().trim().min(1).max(120).nullable().optional(),
    supplied_by_label: z.string().trim().min(1).max(120).nullable().optional(),
    content: z.string().trim().min(1).max(10000).optional(),
    sensitivity: z.enum(memorySensitivities).optional(),
    consent_note: z.string().trim().max(2000).nullable().optional(),
    confirmed: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (value) => Object.values(value).every((field) => field !== undefined),
    "Patch fields cannot be undefined",
  )
  .refine(
    (value) =>
      Object.keys(value).some(
        (field) => field !== "confirmed" && field !== "idempotency_key",
      ),
    "Patch must contain a memory field",
  );

export const deleteMemorySchema = z
  .object({ idempotency_key: z.string().trim().min(1).max(200) })
  .strict();

export type SaveMemoryInput = z.infer<typeof saveMemorySchema>;

export const listMemoriesSchema = z
  .object({
    session_id: z.string().trim().min(1).optional(),
    subject_label: z.string().trim().min(1).max(120).optional(),
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).optional(),
  })
  .strict();

export interface SavedMemory {
  id: string;
  owner_id: string;
  session_id: string | null;
  subject_label: string | null;
  supplied_by_label: string | null;
  content: string;
  sensitivity: (typeof memorySensitivities)[number];
  consent_note: string | null;
  confirmed_at: string;
  created_at: string;
  updated_at: string;
}

const localTime = z
  .string()
  .regex(
    /^([01]\d|2[0-3]):[0-5]\d$/,
    "Time must use HH:MM in 24-hour local time",
  );
const daysOfWeek = z
  .array(z.number().int().min(0).max(6))
  .min(1)
  .max(7)
  .refine((days) => new Set(days).size === days.length, "Days must be unique");
const quietHoursSchema = z
  .object({ start: localTime, end: localTime })
  .strict()
  .refine(
    (value) => value.start !== value.end,
    "Quiet-hour boundaries cannot be equal",
  );

export const createInvitationScheduleSchema = z
  .object({
    idempotency_key: z.string().trim().min(1).max(200),
    days_of_week: daysOfWeek,
    local_time: localTime,
    timezone: ianaTimezone,
    enabled: z.boolean().default(true),
    quiet_hours: quietHoursSchema.nullable().default(null),
  })
  .strict();

export const updateInvitationScheduleSchema = z
  .object({
    idempotency_key: z.string().trim().min(1).max(200),
    days_of_week: daysOfWeek.optional(),
    local_time: localTime.optional(),
    timezone: ianaTimezone.optional(),
    enabled: z.boolean().optional(),
    quiet_hours: quietHoursSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (value) => Object.values(value).every((field) => field !== undefined),
    "Patch fields cannot be undefined",
  )
  .refine(
    (value) => Object.keys(value).some((field) => field !== "idempotency_key"),
    "Patch must contain a field",
  );

export const deleteInvitationScheduleSchema = z
  .object({ idempotency_key: z.string().trim().min(1).max(200) })
  .strict();

export type CreateInvitationScheduleInput = z.infer<
  typeof createInvitationScheduleSchema
>;

export const invitationScheduleListQuerySchema = z
  .object({
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

export type InvitationScheduleListQuery = z.input<
  typeof invitationScheduleListQuerySchema
>;

export interface InvitationSchedule extends Omit<
  CreateInvitationScheduleInput,
  "idempotency_key"
> {
  id: string;
  owner_id: string;
  created_at: string;
  updated_at: string;
  enabled_at: string | null;
}

export interface Invitation {
  id: string;
  owner_id: string;
  schedule_id: string;
  local_date: string;
  scheduled_local_time: string;
  scheduled_at: string;
  created_at: string;
}

export const invitationListQuerySchema = z
  .object({
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).optional(),
  })
  .strict();

export type InvitationListQuery = z.input<typeof invitationListQuerySchema>;

export const exportDataSchema = z
  .object({ format: z.enum(["json", "csv"]) })
  .strict();

export const deleteAllDataSchema = z
  .object({
    confirmation: z.literal("DELETE_ALL_USER_DATA"),
    idempotency_key: z.string().trim().min(1).max(200),
  })
  .strict();

export type ExportDataInput = z.infer<typeof exportDataSchema>;
export type DeleteAllDataInput = z.infer<typeof deleteAllDataSchema>;

export interface ExportArtifact {
  format: "json" | "csv";
  artifact_path: string;
  created_at: string;
}

export interface DeleteAllDataReceipt {
  deleted: true;
  owner_id: string;
  deleted_at: string;
}

export const createCardSchema = z
  .object({
    deck_id: z.string().trim().min(1),
    question: z.string().trim().min(1).max(2000),
    depth: metadataValue,
    topics: z.array(metadataValue).min(1),
    relationship_contexts: z.array(metadataValue).min(1),
    estimated_minutes: z.number().int().positive().max(1440),
    origin: z.literal("custom"),
  })
  .strict();

export const updateCardSchema = z
  .object({
    question: z.string().trim().min(1).max(2000).optional(),
    depth: metadataValue.optional(),
    topics: z.array(metadataValue).min(1).optional(),
    relationship_contexts: z.array(metadataValue).min(1).optional(),
    estimated_minutes: z.number().int().positive().max(1440).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    for (const [field, fieldValue] of Object.entries(value)) {
      if (fieldValue === undefined) {
        context.addIssue({
          code: "custom",
          message: "Patch fields cannot be undefined",
          path: [field],
        });
      }
    }
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "Patch must contain a field",
  );

export type CreateCardInput = z.infer<typeof createCardSchema>;
export type UpdateCardInput = z.infer<typeof updateCardSchema>;

export interface Deck extends CreateDeckInput {
  id: string;
  owner_id: string;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface Card extends CreateCardInput {
  id: string;
  owner_id: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CardDraw {
  id: string;
  owner_id: string;
  card_id: string;
  card_snapshot: Card;
  drawn_at: string;
  status: "drawn" | "skipped" | "used";
  session_id: string | null;
}

export interface Favorite {
  owner_id: string;
  card_id: string;
  created_at: string;
  updated_at: string;
}

export class DomainError extends Error {
  public constructor(
    public readonly code:
      | "VALIDATION_ERROR"
      | "NOT_FOUND"
      | "CONFLICT"
      | "NO_MATCH"
      | "INTEGRATION_UNAVAILABLE",
    message: string,
    public readonly field: string | null = null,
  ) {
    super(message);
  }
}
