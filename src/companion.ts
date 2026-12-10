import { resolve } from "node:path";

export interface CompanionConfiguration {
  artifactDirectory: string;
  databasePath: string;
  ownerId: string;
  port: number;
}

export function companionConfiguration(
  environment: NodeJS.ProcessEnv = process.env,
): CompanionConfiguration {
  const port = Number(environment.LOVE_GOBLIN_PORT ?? "3000");
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error("LOVE_GOBLIN_PORT must be an integer from 0 through 65535");
  }
  return {
    artifactDirectory: resolve(
      environment.LOVE_GOBLIN_EXPORT_DIRECTORY ?? "love-goblin-exports",
    ),
    databasePath: resolve(
      environment.LOVE_GOBLIN_DATABASE ?? "love-goblin.sqlite",
    ),
    ownerId: environment.LOVE_GOBLIN_OWNER_ID ?? "local",
    port,
  };
}
