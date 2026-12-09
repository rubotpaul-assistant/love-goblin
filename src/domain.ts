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

export interface Deck extends CreateDeckInput {
  id: string;
  owner_id: string;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

export class DomainError extends Error {
  public constructor(
    public readonly code: "VALIDATION_ERROR" | "NOT_FOUND" | "CONFLICT",
    message: string,
    public readonly field: string | null = null,
  ) {
    super(message);
  }
}
