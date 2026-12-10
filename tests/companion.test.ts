import { describe, expect, it } from "vitest";
import { companionConfiguration } from "../src/companion";

describe("companion configuration", () => {
  it("provides runnable local defaults", () => {
    expect(companionConfiguration({})).toMatchObject({
      ownerId: "local",
      port: 3000,
    });
  });

  it("accepts explicit local settings", () => {
    expect(
      companionConfiguration({
        LOVE_GOBLIN_DATABASE: "data.sqlite",
        LOVE_GOBLIN_EXPORT_DIRECTORY: "exports",
        LOVE_GOBLIN_OWNER_ID: "alice",
        LOVE_GOBLIN_PORT: "4173",
      }),
    ).toMatchObject({ ownerId: "alice", port: 4173 });
  });

  it.each(["-1", "65536", "1.5", "not-a-port"])(
    "rejects invalid port %s",
    (port) => {
      expect(() => companionConfiguration({ LOVE_GOBLIN_PORT: port })).toThrow(
        "LOVE_GOBLIN_PORT must be an integer",
      );
    },
  );
});
