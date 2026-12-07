import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The cloud SessionStart hook (scripts/cloud/session-start.sh, docs/dev/cloud-sessions.md) must do nothing on a
 * developer's machine: outside a cloud session (CLAUDE_CODE_REMOTE != "true") it exits 0 at once, prints nothing
 * and touches no file.
 */
const SCRIPT = path.resolve(import.meta.dirname, "session-start.sh");
const hasBash = spawnSync("bash", ["-c", "exit 0"]).status === 0;

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe.skipIf(!hasBash)("cloud session-start hook outside a cloud session", () => {
  it.each([undefined, "false", "1", ""])("CLAUDE_CODE_REMOTE=%s: exits 0, prints nothing, creates nothing", (remote) => {
    dir = mkdtempSync(path.join(tmpdir(), "aqar-hook-"));
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PROJECT_DIR: dir };
    if (remote === undefined) delete env.CLAUDE_CODE_REMOTE;
    else env.CLAUDE_CODE_REMOTE = remote;
    const run = spawnSync("bash", [SCRIPT], { cwd: dir, env, encoding: "utf8", timeout: 20_000 });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
    expect(readdirSync(dir)).toEqual([]);
  });

  it("the hook in .claude/settings.json runs this script on startup and resume", () => {
    const settings = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../.claude/settings.json"), "utf8"));
    const start = settings.hooks.SessionStart as Array<{ matcher: string; hooks: Array<{ type: string; command: string; timeout: number }> }>;
    expect(start).toHaveLength(1);
    expect(start[0]!.matcher).toBe("startup|resume");
    expect(start[0]!.hooks[0]).toEqual({ type: "command", command: 'bash "$CLAUDE_PROJECT_DIR"/scripts/cloud/session-start.sh', timeout: 900 });
  });
});
