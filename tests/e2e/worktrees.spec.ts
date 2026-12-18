import { screenshot } from "../fixtures/screenshot";
import { relayEnv, test, expect, _electron as electron } from "../fixtures/electron";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
  realpath,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { fixtureServer } from "../fixtures/gitea";
import { fakeCli, pathWith } from "../fixtures/fake-cli";
import {
  openInFileTree,
  openSurface,
  openThreadCard,
  openThreadChanges,
  panelToggle,
} from "../fixtures/navigation";

test("a worktree thread is its own branch: the header follows it, commits there and merges into main", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relay-worktree-")));
  const repo = join(root, "project"),
    bin = join(root, "bin"),
    data = join(root, "data");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  const fixture = await fixtureServer();
  await mkdir(repo);
  await mkdir(bin);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("remote", "add", "origin", fixture.serverUrl + "/Web/web-store.git");
  await writeFile(join(repo, "README.md"), "# Cache\n");
  await mkdir(join(repo, "src"));
  await writeFile(join(repo, "src/cache.ts"), "export const cache = 1;\n");
  git("add", ".");
  git("commit", "-qm", "Base");
  // Another thread's work in progress stays in the checkout.
  await writeFile(join(repo, "notes.txt"), "mine\n");
  await fakeCli(
    join(bin, "codex"),
    await readFile(resolve("tests/fixtures/room-agent.cjs"), "utf8"),
  );
  const env = relayEnv();
  const app = await electron.launch({
    env: {
      ...env,
      ...pathWith(env, bin),
      RELAY_TEST_DATA: data,
      RELAY_FIXTURE_TITLE_MS: "1500",
    },
  });
  let server: number | undefined;
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, repo) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [repo],
      });
    }, repo);
    await page.evaluate(async (url) => {
      await window.relay.connect(url, "test-token");
      await window.relay.addProject();
    }, fixture.serverUrl);
    await page.reload();

    // Pick the worktree before the first message.
    await page.getByRole("button", { name: /Current checkout/ }).click();
    await page
      .getByRole("menuitem", { name: "New worktree", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: /New worktree/ }),
    ).toBeVisible();
    await screenshot(page, { path: "test-results/worktree-new-thread.png" });
    await page.getByLabel("Message project").fill("fixture edit files");
    // Coming back to the draft finds it where it was going to work.
    await page.reload();
    await expect(
      page.getByRole("button", { name: /New worktree/ }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    // The agent waits while the worktree takes the title's name.
    const naming = page.getByTitle(/^Naming the worktree/);
    await expect(naming).toBeVisible();
    await screenshot(page, { path: "test-results/worktree-naming.png" });
    await expect(page.getByText("needed no change")).toBeVisible();
    await expect(naming).toBeHidden();

    // The agent worked in the worktree, on its own branch from the last commit.
    const folder = join(data, "worktrees", "project");
    const [leaf] = await readdir(folder);
    const worktree = join(folder, leaf);
    const inWorktree = (...args: string[]) =>
      execFileSync("git", ["-C", worktree, ...args], {
        encoding: "utf8",
      }).trim();
    // Named after the thread's title, not the message, before the agent ran.
    expect(leaf).toBe("cache-guard-behavior");
    expect(await readFile(join(worktree, "src/guard.ts"), "utf8")).toBe(
      "export const guard = true;\n",
    );
    expect(existsSync(join(worktree, "notes.txt"))).toBe(false);
    expect(await readFile(join(repo, "README.md"), "utf8")).toBe("# Cache\n");
    expect(existsSync(join(repo, "src/guard.ts"))).toBe(false);
    // The card names the thread's branch.
    await openThreadCard(page);
    await expect(
      page
        .getByRole("complementary", { name: "Running processes" })
        .getByTitle("relay/cache-guard-behavior", { exact: true }),
    ).toBeVisible();

    // The card follows the thread: its changes and Files show the worktree.
    await openThreadChanges(page);
    const local = page.getByRole("region", { name: "Local changes" });
    await expect(
      local.getByRole("button", { name: "Added src/guard.ts", exact: true }),
    ).toBeVisible();
    await expect(
      local.getByRole("button", { name: "Modified README.md", exact: true }),
    ).toBeVisible();
    await expect(local).not.toContainText("notes.txt");
    await expect(page.locator(".pane-header-detail").first()).toHaveText(
      "worktree",
    );
    await openSurface(page, "Files");
    const fileList = page.locator(".project-file-list");
    await openInFileTree(page, "src/guard.ts");
    await expect(
      fileList.getByRole("treeitem", { name: "guard.ts", exact: true }),
    ).toBeVisible();
    await expect(fileList).not.toContainText("notes.txt");
    await screenshot(page, { path: "test-results/worktree-header.png" });
    await panelToggle(page).click();

    // What the branch has that main doesn't lists beside the editor, and a
    // file opens with its changes since main.
    await openThreadCard(page);
    const menu = page.locator("button.composer-branch-trigger.workspace-trigger");
    await menu.click();
    await expect(page.locator(".worktree-menu")).toContainText(
      "2 files not in main",
    );
    await screenshot(page, { path: "test-results/worktree-menu.png" });
    await page.getByRole("menuitem", { name: "Changes against main" }).click();
    const changes = page.getByRole("region", { name: "Changes against main" });
    await expect(changes).toContainText("guard.ts");
    await expect(changes).toContainText("README.md");
    await expect(changes).not.toContainText("notes.txt");
    const editor = page.locator(".project-inline-editor");
    await expect(editor.locator(".editor-bar-baseline")).toHaveText("Changes since main");
    await changes.getByRole("button", { name: /guard\.ts/ }).click();
    await expect(editor.locator(".editor-bar")).toContainText("guard.ts");
    await expect(editor.locator(".cm-changedLine")).toContainText("export const guard = true;");

    // A process running in the worktree says so in Running.
    // Started from a subshell that exits at once, so it runs on its own like `nohup … &`.
    execFileSync("sh", [
      "-c",
      `cd ${JSON.stringify(worktree)} && (exec ${JSON.stringify(process.execPath)} -e "require('http').createServer().listen(0);setInterval(()=>{},1000)" </dev/null >/dev/null 2>&1 &)`,
    ]);
    server = Number(
      execFileSync("pgrep", ["-f", "createServer\\(\\).listen\\(0\\)"], {
        encoding: "utf8",
      })
        .trim()
        .split("\n")[0],
    );
    await openThreadCard(page);
    const running = page.getByRole("complementary", {
      name: "Running processes",
    });
    await expect(running).toContainText("worktree", { timeout: 20000 });
    await screenshot(running, { path: "test-results/worktree-running.png" });

    // The header's Git button commits on the worktree's branch.
    const commitIn = async (message: string) => {
      await page.getByRole("button", { name: "More Git actions" }).click();
      await page.getByRole("menuitem", { name: "Commit", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Commit" });
      await sheet.getByLabel("Commit message", { exact: true }).fill(message);
      await sheet.getByRole("button", { name: "Commit", exact: true }).click();
      await expect(sheet).toBeHidden();
    };
    await commitIn("Add the cache guard");
    expect(inWorktree("log", "-1", "--format=%s")).toBe("Add the cache guard");
    expect(inWorktree("branch", "--show-current")).toBe(
      "relay/cache-guard-behavior",
    );
    expect(git("rev-list", "--count", "HEAD")).toBe("1");

    // Landing moves main in the checkout, around its work in progress.
    // The fixture remote isn't a Git server, so nothing is pushed.
    const mergeIntoMain = async () => {
      await page.getByRole("button", { name: "More Git actions" }).click();
      await page.getByRole("menuitem", { name: "Merge into main" }).click();
      const sheet = page.getByRole("dialog", { name: "Merge branch" });
      await expect(sheet).toContainText(
        "Also moves main where it's checked out",
      );
      await sheet.getByLabel(/Push main to/).uncheck();
      await sheet
        .getByRole("button", { name: "Merge into main", exact: true })
        .click();
      return sheet;
    };
    await mergeIntoMain();
    const merged = page.getByRole("dialog", { name: "Merged into main" });
    await expect(merged).toBeVisible();
    await screenshot(page, { path: "test-results/worktree-merged.png" });
    await merged.getByRole("button", { name: "Done" }).click();
    expect(git("rev-list", "--count", "HEAD")).toBe("2");
    expect(await readFile(join(repo, "src/guard.ts"), "utf8")).toBe(
      "export const guard = true;\n",
    );
    expect(await readFile(join(repo, "README.md"), "utf8")).toBe(
      "# Cache\nEdited by the agent.\n",
    );
    expect(await readFile(join(repo, "notes.txt"), "utf8")).toBe("mine\n");
    await expect(page.locator(".message-note-landed")).toHaveText(
      "Merged into main",
    );

    // Both sides change the same lines: nothing lands; catching up with main
    // leaves the conflict marked in the worktree.
    await page
      .getByLabel("Message project")
      .fill("fixture edit files once more");
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    await expect(page.locator(".project-message.assistant")).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: "Stop answer", exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(() => readFile(join(worktree, "README.md"), "utf8"))
      .toBe("# Cache\nEdited by the agent.\nEdited by the agent.\n");
    await writeFile(
      join(repo, "README.md"),
      "# Cache\nEdited by the agent.\nMine too.\n",
    );
    git("commit", "-qam", "Mine too");
    await commitIn("Edit again");
    const sheet = await mergeIntoMain();
    await expect(sheet).toContainText("These files conflict");
    expect(git("log", "-1", "--format=%s")).toBe("Mine too");
    await screenshot(page, { path: "test-results/worktree-conflict.png" });
    await sheet
      .getByRole("button", {
        name: "Merge main into relay/cache-guard-behavior",
      })
      .click();
    await expect(sheet).toContainText("with conflicts marked");
    const marked = await readFile(join(worktree, "README.md"), "utf8");
    expect(marked).toContain("<<<<<<<");
    expect(marked).toContain("Mine too.");
    await sheet.getByRole("button", { name: "Close dialog" }).click();
    await openThreadChanges(page);
    await expect(
      local
        .getByRole("button", { name: "Conflict README.md", exact: true })
        .first(),
    ).toBeVisible();

    // Removing asks first while changes aren't in main; the process stops with it.
    await openThreadCard(page);
    await menu.click();
    await page.getByRole("menuitem", { name: "Remove worktree" }).click();
    await page
      .getByRole("dialog", { name: "Remove the worktree?" })
      .getByRole("button", { name: "Remove worktree" })
      .click();
    await expect(
      page.getByText("Worktree removed", { exact: true }),
    ).toBeVisible();
    expect(existsSync(worktree)).toBe(false);
    expect(git("branch", "--list", "relay/cache-guard-behavior")).toBe("");
    // It was the only process, so the list goes away.
    await expect(running.locator(".running-tasks-list")).toHaveCount(0);
  } finally {
    if (server)
      try {
        process.kill(server);
      } catch {}
    await app.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a project-folder thread moves into its own worktree mid-conversation and its agent carries on there", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relay-move-")));
  const repo = join(root, "project"),
    bin = join(root, "bin"),
    data = join(root, "data"),
    capture = join(root, "agent.jsonl");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
  const fixture = await fixtureServer();
  await mkdir(repo);
  await mkdir(bin);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.invalid");
  git(
    repo,
    "remote",
    "add",
    "origin",
    fixture.serverUrl + "/Web/web-store.git",
  );
  await writeFile(join(repo, "README.md"), "# Cache\n");
  await writeFile(join(repo, ".gitignore"), ".env\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "Base");
  // Uncommitted work no thread made moves along too; ignored files stay.
  await writeFile(join(repo, "notes.txt"), "mine\n");
  await writeFile(join(repo, ".env"), "SECRET=1\n");
  await fakeCli(
    join(bin, "codex"),
    await readFile(resolve("tests/fixtures/room-agent.cjs"), "utf8"),
  );
  const env = relayEnv();
  const app = await electron.launch({
    env: {
      ...env,
      ...pathWith(env, bin),
      RELAY_AGENT_CAPTURE: capture,
      RELAY_TEST_DATA: data,
    },
  });
  const records = async () =>
    (await readFile(capture, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  const send = async (text: string) => {
    await page.getByLabel("Message project").fill(text);
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
  };
  const page = await app.firstWindow();
  try {
    await app.evaluate(({ dialog }, repo) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [repo],
      });
    }, repo);
    await page.evaluate(async (url) => {
      await window.relay.connect(url, "test-token");
      await window.relay.addProject();
    }, fixture.serverUrl);
    await page.reload();

    await send("fixture edit files");
    await expect(page.getByText("needed no change")).toBeVisible();
    expect(await readFile(join(repo, "src/guard.ts"), "utf8")).toBe(
      "export const guard = true;\n",
    );
    // The answer shows before its turn ends, and a running turn can't move.
    await expect(
      page.getByRole("button", { name: "Stop answer", exact: true }),
    ).toHaveCount(0);

    // With no worktree to choose, a started thread's composer has no workspace slot.
    await expect(page.locator(".workspace-trigger")).toHaveCount(0);
    await page
      .locator(".sb-thread.selected, .sb-card.selected")
      .first()
      .click({ button: "right" });
    await page
      .locator(".sb-menu")
      .getByRole("menuitem", { name: "Move into its own worktree…" })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Move into its own worktree?",
    });
    for (const name of ["README.md", "guard.ts", "notes.txt"])
      await expect(dialog.getByTitle(new RegExp(name))).toBeVisible();
    await expect(dialog.getByTitle(".env", { exact: true })).toHaveCount(0);
    await screenshot(page, { path: "test-results/worktree-move-dialog.png" });
    await dialog.getByRole("button", { name: "Move to worktree" }).click();
    await expect(dialog).toBeHidden();
    // The card names the worktree by its folder.
    await openThreadCard(page);
    await expect(
      page
        .getByRole("complementary", { name: "Running processes" })
        .locator(".workspace-trigger"),
    ).toBeVisible();

    const folder = join(data, "worktrees", "project");
    const [leaf] = await readdir(folder);
    const worktree = join(folder, leaf);
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect(await readFile(join(repo, ".env"), "utf8")).toBe("SECRET=1\n");
    expect(await readFile(join(worktree, "src/guard.ts"), "utf8")).toBe(
      "export const guard = true;\n",
    );
    expect(await readFile(join(worktree, "notes.txt"), "utf8")).toBe("mine\n");
    expect(await readFile(join(worktree, "README.md"), "utf8")).toContain(
      "Edited by the agent.",
    );

    // The same session resumes in the worktree, told once that it moved.
    await send("where are we now");
    await expect(page.getByText("The cache guard prevents")).toBeVisible();
    let seen = await records();
    const resumed = seen.filter((r) => r.method === "thread/resume").at(-1);
    expect(resumed.thread).toMatchObject({
      threadId: "fixture-thread",
      cwd: worktree,
    });
    const told = (r: { turn?: { input: { text?: string }[] } }) =>
      r.turn?.input.some((i) =>
        i.text?.includes("moved out of the project folder"),
      );
    expect(seen.filter(told)).toHaveLength(1);
    expect(seen.filter(told)[0].turn.input.at(-1).text).toContain(worktree);

    await send("and again");
    await expect(page.getByText("The cache guard prevents")).toHaveCount(2);
    seen = await records();
    // The thread's title runs beside its first answer, in a folder of its own.
    expect(
      seen.filter((r) => r.turn && !/relay-helper-/.test(r.cwd)),
    ).toHaveLength(3);
    expect(seen.filter(told)).toHaveLength(1);
    await screenshot(page, { path: "test-results/worktree-moved.png" });
  } finally {
    await app.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true });
  }
});
