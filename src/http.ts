import Fastify, { type FastifyInstance } from "fastify";
import Database from "better-sqlite3";
import { CardService, DeckService } from "./database";
import { DomainError } from "./domain";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const LOOPBACK_HOST = "127.0.0.1";
const ALLOWED_METHODS = "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS";
const ALLOWED_HEADERS = "Content-Type,X-Love-Goblin-Client,Idempotency-Key";

export interface HttpServerOptions {
  allowedOrigins?: readonly string[];
  logger?: boolean;
  database?: Database.Database;
}

function statusFor(error: DomainError): number {
  if (error.code === "NOT_FOUND") return 404;
  if (error.code === "CONFLICT") return 409;
  return 400;
}

function normalizeOrigins(origins: readonly string[]): Set<string> {
  const normalized = new Set<string>();
  for (const origin of origins) {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported HTTP origin protocol: ${parsed.protocol}`);
    }
    normalized.add(parsed.origin);
  }
  return normalized;
}

export function createHttpServer(
  options: HttpServerOptions = {},
): FastifyInstance {
  const allowedOrigins = normalizeOrigins(
    options.allowedOrigins ?? [
      "http://127.0.0.1:4173",
      "http://localhost:4173",
    ],
  );
  const server = Fastify({ logger: options.logger ?? false });

  if (options.database) {
    const decks = new DeckService(options.database);
    const cards = new CardService(options.database);
    server.setErrorHandler((error, _request, reply) => {
      if (error instanceof DomainError) {
        return reply.code(statusFor(error)).send({
          ok: false,
          error: {
            code: error.code,
            message: error.message,
            field: error.field,
          },
        });
      }
      return reply.code(500).send({
        ok: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Request failed",
          field: null,
        },
      });
    });
    server.post<{ Params: { ownerId: string }; Body: unknown }>(
      "/owners/:ownerId/decks",
      async (request, reply) =>
        reply.code(201).send({
          ok: true,
          data: decks.create(request.params.ownerId, request.body),
        }),
    );
    server.get<{ Params: { ownerId: string; id: string } }>(
      "/owners/:ownerId/decks/:id",
      async (request) => ({
        ok: true,
        data: decks.get(request.params.ownerId, request.params.id),
      }),
    );
    server.patch<{ Params: { ownerId: string; id: string }; Body: unknown }>(
      "/owners/:ownerId/decks/:id",
      async (request) => ({
        ok: true,
        data: decks.update(
          request.params.ownerId,
          request.params.id,
          request.body,
        ),
      }),
    );
    server.post<{ Params: { ownerId: string; id: string } }>(
      "/owners/:ownerId/decks/:id/archive",
      async (request) => ({
        ok: true,
        data: decks.archive(request.params.ownerId, request.params.id),
      }),
    );
    server.delete<{ Params: { ownerId: string; id: string } }>(
      "/owners/:ownerId/decks/:id",
      async (request) => ({
        ok: true,
        data: decks.delete(request.params.ownerId, request.params.id),
      }),
    );
    server.post<{ Params: { ownerId: string }; Body: unknown }>(
      "/owners/:ownerId/cards",
      async (request, reply) =>
        reply.code(201).send({
          ok: true,
          data: cards.create(request.params.ownerId, request.body),
        }),
    );
    server.get<{ Params: { ownerId: string; id: string } }>(
      "/owners/:ownerId/cards/:id",
      async (request) => ({
        ok: true,
        data: cards.get(request.params.ownerId, request.params.id),
      }),
    );
    server.patch<{ Params: { ownerId: string; id: string }; Body: unknown }>(
      "/owners/:ownerId/cards/:id",
      async (request) => ({
        ok: true,
        data: cards.update(
          request.params.ownerId,
          request.params.id,
          request.body,
        ),
      }),
    );
    server.post<{ Params: { ownerId: string; id: string } }>(
      "/owners/:ownerId/cards/:id/archive",
      async (request) => ({
        ok: true,
        data: cards.archive(request.params.ownerId, request.params.id),
      }),
    );
    server.delete<{ Params: { ownerId: string; id: string } }>(
      "/owners/:ownerId/cards/:id",
      async (request) => ({
        ok: true,
        data: cards.delete(request.params.ownerId, request.params.id),
      }),
    );
  }

  server.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      return reply.code(403).send({
        ok: false,
        error: {
          code: "UNAUTHORIZED",
          message:
            "This request origin is not allowed. Use the local Love Goblin UI.",
          field: null,
        },
      });
    }
    if (origin !== undefined) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Access-Control-Allow-Methods", ALLOWED_METHODS);
      reply.header("Access-Control-Allow-Headers", ALLOWED_HEADERS);
      reply.header("Vary", "Origin");
    }
    if (
      MUTATING_METHODS.has(request.method) &&
      origin === undefined &&
      request.headers["x-love-goblin-client"] !== "local"
    ) {
      return reply.code(403).send({
        ok: false,
        error: {
          code: "UNAUTHORIZED",
          message:
            "Local API mutations require an allowed Origin or X-Love-Goblin-Client: local.",
          field: null,
        },
      });
    }
  });

  server.options("*", async (_request, reply) => reply.code(204).send());
  server.get("/health", async () => ({ ok: true, data: { status: "ready" } }));
  return server;
}

export async function listenOnLoopback(
  server: FastifyInstance,
  port = 3000,
): Promise<string> {
  return server.listen({ host: LOOPBACK_HOST, port });
}
