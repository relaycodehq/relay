import { relayEnv, test, expect, _electron as electron } from "../fixtures/electron";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { fakeCli, pathWith } from "../fixtures/fake-cli";
import { openInFileTree, openSurface } from "../fixtures/navigation";

test("digits typed in the Files editor stay in the editor while the agent asks a question", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relay-qkeys-"))),
    repo = join(root, "app"),
    bin = join(root, "bin");
  await mkdir(repo);
  await mkdir(bin);
  await writeFile(join(repo, "notes.md"), "Notes\n");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("add", ".");
  git("commit", "-qm", "Base");
  await fakeCli(
    join(bin, "codex"),
    await readFile(resolve("tests/fixtures/room-agent.cjs"), "utf8"),
  );
  const env = relayEnv();
  const app = await electron.launch({
    env: {
      ...env,
      ...pathWith(env, bin),
      RELAY_TEST_DATA: join(root, "data"),
    },
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [folder],
      });
    }, repo);
    await page.evaluate(() => window.relay.addProject());
    await page.reload();
    await page.getByLabel("Message project").fill("fixture ask question");
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    const questions = page.getByRole("region", {
      name: "Codex needs your input",
    });
    await expect(questions).toBeVisible();
    await page.screenshot({
      path: join(tmpdir(), "relay-codex-question-prompt.png"),
    });

    await openSurface(page, "Files");
    await openInFileTree(page, "notes.md");
    const editor = page.locator(
      '.project-inline-editor [contenteditable="true"]',
    );
    await expect(editor).toBeFocused();
    await editor.locator(".cm-line", { hasText: "Notes" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type("a");
    await expect(editor).toContainText("Notesa");
    await page.keyboard.type("1");

    await expect(editor).toContainText("Notesa1");
    await page.keyboard.press("ControlOrMeta+s");
    await expect
      .poll(() => readFile(join(repo, "notes.md"), "utf8"))
      .toBe("Notesa1\n");
    // Still unanswered: the digit was the editor's.
    await expect(questions).toBeVisible();
    // Outside a field, the digit still picks an answer.
    await questions.locator("legend").click();
    await page.keyboard.press("1");
    await expect(questions).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Stop answer", exact: true }),
    ).toHaveCount(0);
    const openAnswered = async () => {
      const activity = page
        .locator(".agent-activity")
        .filter({ hasText: "Asked you 1 question" });
      // Wait for the end-of-turn fold animation to finish before opening the trace.
      await expect(activity).not.toHaveAttribute("open", "");
      await activity.locator("> summary").click();
      const answered = page.locator(".agent-trace .answered-questions");
      await expect(answered).toHaveCount(1);
      await expect(answered.locator("summary")).toHaveText(
        "Asked you 1 question",
      );
      await expect(answered).toContainText(
        "Which approach should the plan use?",
      );
      await expect(answered.locator(".answered-question-answer")).toHaveText(
        "Small change",
      );
    };
    await openAnswered();
    for (const theme of ["dark", "light"]) {
      await page.evaluate(
        (theme) =>
          window.relay.updateSettingsFile([
            { path: ["appearance", "mode"], value: theme },
          ]),
        theme,
      );
      await page.reload();
      await openAnswered();
      await page.screenshot({
        path: join(tmpdir(), `relay-codex-answered-${theme}.png`),
      });
    }
  } finally {
    await app.close();
  }
});
