import { companionConfiguration } from "./companion";
import { openDatabase } from "./database";
import { createHttpServer, listenOnLoopback } from "./http";

const configuration = companionConfiguration();
const database = openDatabase(configuration.databasePath);
const server = createHttpServer({
  artifactDirectory: configuration.artifactDirectory,
  database,
  logger: true,
  ownerId: configuration.ownerId,
});
const shutdown = async (): Promise<void> => {
  await server.close();
  database.close();
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
void listenOnLoopback(server, configuration.port).catch(
  async (error: unknown) => {
    await shutdown();
    throw error;
  },
);
