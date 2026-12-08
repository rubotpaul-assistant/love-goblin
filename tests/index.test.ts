import { greeting, main } from "../src/index";
import { describe, expect, it, vi } from "vitest";

describe("love-goblin", () => {
  it("returns its greeting", () => {
    expect(greeting()).toBe("Hello from love-goblin!");
  });

  it("prints its greeting", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    main();

    expect(log).toHaveBeenCalledWith("Hello from love-goblin!");
    log.mockRestore();
  });

  it("runs the command-line entry point", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    vi.resetModules();
    await import("../src/cli");

    expect(log).toHaveBeenCalledWith("Hello from love-goblin!");
    log.mockRestore();
  });
});
