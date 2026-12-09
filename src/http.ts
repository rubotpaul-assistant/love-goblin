import Fastify, { type FastifyInstance } from "fastify";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const LOOPBACK_HOST = "127.0.0.1";
const ALLOWED_METHODS = "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS";
const ALLOWED_HEADERS = "Content-Type,X-Love-Goblin-Client,Idempotency-Key";

export interface HttpServerOptions {
  allowedOrigins?: readonly string[];
  logger?: boolean;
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
