import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

const temporaryDirectories: string[] = [];
const statusScript = resolve("scripts/pr-status.sh");

function runWithMock(mockBody: string, ...args: string[]) {
  const directory = mkdtempSync(join(tmpdir(), "love-goblin-status-"));
  temporaryDirectories.push(directory);
  const mockGh = join(directory, "gh");
  writeFileSync(mockGh, `#!/usr/bin/env bash\n${mockBody}\n`);
  chmodSync(mockGh, 0o755);

  return spawnSync("bash", [statusScript, ...args], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${directory}:${process.env.PATH}` },
  });
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("pr-status", () => {
  it("preserves workflow names and reports failed runs", () => {
    const result = runWithMock(
      `if [[ "$1 $2" == "repo view" ]]; then
  echo '{"nameWithOwner":"example/love-goblin"}'
else
  echo '{"workflowName":"TypeScript Quality Checks","headBranch":"feature/foo","status":"completed","conclusion":"failure","jobs":[]}'
fi`,
      "view",
      "123",
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Workflow:   TypeScript Quality Checks");
    expect(result.stdout).toContain("Branch:     feature/foo");
    expect(result.stdout).toContain("Conclusion: failure");
  });

  it("does not treat a comments verdict as merge approval", () => {
    const result = runWithMock(
      `case "$1 $2" in
  "repo view") echo '{"nameWithOwner":"example/love-goblin"}' ;;
  "pr view") echo '{"title":"Example","headRefName":"feature/foo","comments":[{"body":"## Verdict\\n💬 COMMENTS"}]}' ;;
  "run list") echo '[{"databaseId":123,"conclusion":"success","status":"completed"}]' ;;
  "run view") echo '{"jobs":[{"name":"quality","conclusion":"success"}]}' ;;
esac`,
      "status",
      "1",
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Claude Review: ✗ COMMENTS");
    expect(result.stdout).toContain("Verdict: NOT READY TO MERGE");
  });
});
