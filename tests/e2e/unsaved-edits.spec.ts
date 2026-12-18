import {
  relayEnv,
  test,
  expect,
  _electron as electron,
  type Page,
} from "../fixtures/electron";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fakeCli, pathWith } from "../fixtures/fake-cli";
import { openInFileTree, openSurface, pullsNav } from "../fixtures/navigation";

const EDIT = "// not saved yet";

/** Starts a new thread in the project called `name`, through the picker. */
async function newThreadIn(page: Page, name: string) {
  await page
    .getByRole("complementary", { name: "Projects" })
    .getByRole("button", { name: "New thread", exact: true })
    .click();
  const search = page
    .getByRole("dialog", { name: "New thread in…" })
    .getByRole("combobox", { name: "Search projects" });
  await search.fill(name);
  await search.press("Enter");
  await expect(
    page.getByRole("heading", { name: `What should we work on in ${name}?` }),
  ).toBeVisible();
}

test("an unsaved edit survives other threads, projects, pages and branches", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relay-unsaved-"))),
    app1 = join(root, "app"),
    other = join(root, "other"),
    bin = join(root, "bin");
  const git = (repo: string, ...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  await mkdir(bin);
  for (const repo of [app1, other]) {
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "src/a.ts"), "export const a = 1;\n");
    git(repo, "init", "-q", "-b", "main");
    git(repo, "config", "user.name", "Fixture");
    git(repo, "config", "user.email", "fixture@example.invalid");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "Base");
  }
  git(app1, "switch", "-qc", "two");
  await writeFile(join(app1, "src/a.ts"), "export const a = 2;\n");
  git(app1, "commit", "-qam", "Two");
  git(app1, "switch", "-q", "main");
  await fakeCli(
    join(bin, "codex"),
    await readFile(resolve("tests/fixtures/room-agent.cjs"), "utf8"),
  );
  const env = relayEnv();
  const app = await electron.launch({
    env: { ...env, ...pathWith(env, bin), RELAY_TEST_DATA: join(root, "data") },
  });
  try {
    const page = await app.firstWindow();
    page.on("dialog", () => {});
    for (const repo of [other, app1]) {
      await app.evaluate(({ dialog }, folder) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [folder],
        });
      }, repo);
      await page.evaluate(() => window.relay.addProject());
    }
    await page.reload();
    await page.getByRole("button", { name: "View activity" }).click();
    await newThreadIn(page, "app");
    await page.getByLabel("Message project").fill("hello");
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    const card = page.locator(".sb-card.selected");
    await expect(card).toHaveCount(1);
    const id = await card.getAttribute("data-card");
    const back = () => page.locator(`.sb-card[data-card="${id}"]`).click();

    await openSurface(page, "Files");
    await openInFileTree(page, "src/a.ts", { keep: true });
    const editor = page.getByRole("textbox", { name: "src/a.ts", exact: true });
    await editor.press("ControlOrMeta+End");
    await editor.pressSequentially(EDIT);
    const unsaved = page.locator(".editor-tab.unsaved");
    await expect(unsaved).toHaveCount(1);

    await newThreadIn(page, "app");
    await back();
    await expect(editor).toContainText(EDIT);
    await expect(unsaved).toHaveCount(1);

    await newThreadIn(page, "other");
    await openSurface(page, "Files");
    await openInFileTree(page, "src/a.ts");
    await expect(editor).toBeVisible();
    await expect(editor).not.toContainText(EDIT);
    await back();
    await expect(editor).toContainText(EDIT);

    await pullsNav(page).click();
    await expect(editor).toHaveCount(0);
    await back();
    await expect(editor).toContainText(EDIT);

    // Another branch has another version of the file: the edit stays, unsaved.
    const changedOnDisk = page.getByText(/Changed on disk/).first();
    git(app1, "switch", "-q", "two");
    await expect(changedOnDisk).toBeVisible();
    await expect(editor).toContainText(EDIT);
    expect(await readFile(join(app1, "src/a.ts"), "utf8")).toBe(
      "export const a = 2;\n",
    );
    git(app1, "switch", "-q", "main");
    await expect(changedOnDisk).toBeHidden();

    await editor.press("ControlOrMeta+s");
    await expect(unsaved).toHaveCount(0);
    expect(await readFile(join(app1, "src/a.ts"), "utf8")).toContain(EDIT);
  } finally {
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = () => 1;
      })
      .catch(() => {});
    await app.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
});
