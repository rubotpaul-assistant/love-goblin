import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHttpServer, listenOnLoopback } from "../../src/http";

const PORT = 4173;
const ADDRESS = `http://127.0.0.1:${PORT}`;

describe("companion browser acceptance", () => {
  let browser: Browser | undefined;
  let directory: string | undefined;
  let databasePath: string;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    directory = await mkdtemp(join(tmpdir(), "love-goblin-browser-"));
    databasePath = join(directory, "love-goblin.sqlite");
  });

  afterAll(async () => {
    await browser?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("persists creation, filtering, draws, skips, and favorites across restart", async () => {
    const firstDatabase = new Database(databasePath);
    const firstServer = createHttpServer({
      allowedOrigins: [ADDRESS],
      database: firstDatabase,
      ownerId: "browser-owner",
    });
    await listenOnLoopback(firstServer, PORT);
    if (!browser) throw new Error("Browser failed to start");
    const page = await browser.newPage();
    page.setDefaultTimeout(5_000);

    try {
      await page.goto(ADDRESS);
      await page
        .getByRole("status")
        .filter({ hasText: "Create a deck" })
        .waitFor();

      await page.getByLabel("New deck name").fill("   ");
      await page.getByRole("button", { name: "Create deck" }).click();
      await expect(page.getByRole("status").textContent()).resolves.toContain(
        "Deck name is required",
      );

      await page.getByLabel("New deck name").fill("Evening connection");
      await page.getByRole("button", { name: "Create deck" }).click();
      await page.getByLabel("New card question").fill("What felt kind today?");
      await page.getByLabel("Depth", { exact: true }).selectOption("light");
      await page.getByLabel("Topics").fill("gratitude");
      await page.getByLabel("Relationship contexts").fill("partners");
      await page.getByRole("button", { name: "Create card" }).click();
      await expect
        .poll(() => page.getByRole("status").textContent())
        .toContain("Showing 1 cards");
      await page.getByLabel("New card question").fill("What do you need?");
      await page.getByLabel("Depth", { exact: true }).selectOption("deep");
      await page.getByLabel("Topics").fill("needs");
      await page.getByLabel("Relationship contexts").fill("partners");
      await page.getByRole("button", { name: "Create card" }).click();
      await expect
        .poll(() => page.getByRole("status").textContent())
        .toContain("Showing 2 cards");

      await page.getByLabel("Filter cards by depth").selectOption("deep");
      await page.getByText("What do you need?").waitFor();
      await expect(
        page.getByText("What felt kind today?").count(),
      ).resolves.toBe(0);

      await page.getByLabel("Filter cards by depth").selectOption("light");
      await page.getByText("What felt kind today?").waitFor();
      await page.getByRole("button", { name: "Draw a card" }).click();
      await page.getByRole("heading", { name: "Drawn card" }).waitFor();
      await page.getByRole("button", { name: "Add to favorites" }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "added to favorites" })
        .waitFor();
      await page.getByRole("button", { name: "Skip this card" }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "Card skipped" })
        .waitFor();

      await page.getByLabel("When you connected").fill("2026-12-10T12:00");
      await page.getByLabel("Participant labels").fill("Partner, me");
      await page.getByLabel("Private reflection").fill("This stays owner-only");
      await page.getByRole("button", { name: "Save session" }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "Private reflection remains private" })
        .waitFor();
      await page.getByText("active · Partner, me").waitFor();
      await expect(
        page.getByText("This stays owner-only").count(),
      ).resolves.toBe(0);

      await page.getByLabel("Subject label").fill("Partner");
      await page
        .getByLabel("Memory", { exact: true })
        .fill("Likes quiet walks");
      await page
        .getByLabel("I confirm that I want to save this memory")
        .check();
      await page.getByRole("button", { name: "Save memory" }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "Private memory saved with confirmation" })
        .waitFor();
      await page.getByText("Likes quiet walks").waitFor();

      await page.getByLabel("Subject label").fill("Family");
      await page.getByLabel("Memory", { exact: true }).fill("Sunday calls");
      await page
        .getByLabel("I confirm that I want to save this memory")
        .check();
      await page.getByRole("button", { name: "Save memory" }).click();
      await page.getByText("Sunday calls").waitFor();
      await page.getByLabel("Filter by subject").fill("Partner");
      await page.getByLabel("Filter by subject").press("Tab");
      await page.getByText("Likes quiet walks").waitFor();
      await expect.poll(() => page.getByText("Sunday calls").count()).toBe(0);
      await page
        .getByText("Likes quiet walks")
        .locator("xpath=..")
        .getByRole("button", { name: "Delete memory" })
        .click();
      await page
        .getByRole("status")
        .filter({ hasText: "Memory deleted" })
        .waitFor();
      await expect(page.getByText("Likes quiet walks").count()).resolves.toBe(
        0,
      );

      const dueAt = new Date(Date.now() - 60_000);
      const dueTime = `${String(dueAt.getUTCHours()).padStart(2, "0")}:${String(
        dueAt.getUTCMinutes(),
      ).padStart(2, "0")}`;
      await page.getByLabel("Days").selectOption(String(dueAt.getUTCDay()));
      await page.getByLabel("Local time").fill(dueTime);
      await page
        .getByRole("button", { name: "Save invitation schedule" })
        .click();
      await page
        .getByRole("status")
        .filter({ hasText: "Invitation schedule saved" })
        .waitFor();
      firstDatabase
        .prepare(
          "UPDATE invitation_schedules SET enabled_at = ? WHERE owner_id = ?",
        )
        .run(new Date(Date.now() - 120_000).toISOString(), "browser-owner");
      await page
        .getByRole("button", { name: "Check for due invitations" })
        .click();
      await page
        .getByRole("status")
        .filter({ hasText: "Invitation inbox is up to date" })
        .waitFor();
      await page.getByText(/Invitation for/).waitFor();
      await page.getByRole("button", { name: "Pause schedule" }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "Invitation schedule paused" })
        .waitFor();
      await page.getByRole("button", { name: "Resume schedule" }).click();
      await page
        .getByRole("status")
        .filter({ hasText: "Invitation schedule resumed" })
        .waitFor();
    } finally {
      await page.close();
      await firstServer.close();
      firstDatabase.close();
    }

    const restartedDatabase = new Database(databasePath);
    const restartedServer = createHttpServer({
      allowedOrigins: [ADDRESS],
      database: restartedDatabase,
      ownerId: "browser-owner",
    });
    await listenOnLoopback(restartedServer, PORT);
    const restartedPage = await browser.newPage();
    try {
      await restartedPage.goto(ADDRESS);
      await restartedPage
        .getByRole("button", { name: "Evening connection" })
        .click();
      await restartedPage.getByText("What felt kind today?").waitFor();
      await expect(
        restartedPage.getByText("What felt kind today?").count(),
      ).resolves.toBe(1);
      await expect(
        restartedPage.getByText("What do you need?").count(),
      ).resolves.toBe(1);

      const favorites = await restartedPage.request.get(
        `${ADDRESS}/api/favorites`,
      );
      expect((await favorites.json()).data.items).toHaveLength(1);

      await restartedPage.getByText("active · Partner, me").waitFor();
      await expect(
        restartedPage.getByText("This stays owner-only").count(),
      ).resolves.toBe(0);
      const sessionHistory = await restartedPage.request.get(
        `${ADDRESS}/api/sessions`,
      );
      expect(await sessionHistory.text()).not.toContain(
        "This stays owner-only",
      );
      await restartedPage.getByLabel("Filter by subject").fill("Family");
      await restartedPage.getByLabel("Filter by subject").press("Tab");
      await restartedPage.getByText("Sunday calls").waitFor();
      await expect
        .poll(() => restartedPage.getByText("Likes quiet walks").count())
        .toBe(0);
      await restartedPage
        .getByRole("button", { name: "Pause schedule" })
        .waitFor();
      await restartedPage.getByText(/Invitation for/).waitFor();

      await restartedPage.getByRole("button", { name: "Export JSON" }).click();
      await restartedPage.getByText(/JSON export saved privately at/).waitFor();
      await restartedPage
        .getByRole("button", { name: "Export CSV bundle" })
        .click();
      await restartedPage.getByText(/CSV export saved privately at/).waitFor();
      await restartedPage
        .getByLabel("Type DELETE ALL MY LOVE GOBLIN DATA to confirm")
        .fill("DELETE EVERYTHING");
      await restartedPage
        .getByRole("button", { name: "Delete all local data" })
        .click();
      await restartedPage
        .getByRole("status")
        .filter({ hasText: "Enter the exact deletion confirmation" })
        .waitFor();
      await restartedPage
        .getByLabel("Type DELETE ALL MY LOVE GOBLIN DATA to confirm")
        .fill("DELETE ALL MY LOVE GOBLIN DATA");
      await restartedPage
        .getByRole("button", { name: "Delete all local data" })
        .click();
      await restartedPage
        .getByRole("status")
        .filter({ hasText: "All local Love Goblin data was deleted" })
        .waitFor();
      await restartedPage.getByText("No custom decks yet.").waitFor();
      await restartedPage.getByText("No saved sessions yet.").waitFor();
      await restartedPage.getByText("No saved memories yet.").waitFor();
      await restartedPage.getByText("No invitation schedules yet.").waitFor();
      await restartedPage.getByText("No invitations yet.").waitFor();
    } finally {
      await restartedPage.close();
      await restartedServer.close();
      restartedDatabase.close();
    }
  }, 60_000);
});
