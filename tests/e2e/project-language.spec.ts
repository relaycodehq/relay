import { relayEnv, test, expect, _electron as electron } from "../fixtures/electron";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { languageProject, reviewPath } from "../fixtures/language-project";
import {
  openInFileTree,
  openSurface,
  panelToggle,
} from "../fixtures/navigation";

test("local Angular projects run checks and symbol navigation without a Gitea account", async () => {
  const repo = await languageProject("https://gitea.example.invalid", true),
    data = await mkdtemp(join(tmpdir(), "relay-local-language-ui-"));
  const env = relayEnv();
  const app = await electron.launch({
    env: {
      ...env,
      RELAY_TEST_DATA: data,
    },
  });
  try {
    const page = await app.firstWindow();
    page.on("dialog", () => {});
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [dir],
      });
    }, repo.root);
    await page
      .getByRole("button", { name: "Add project folder", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Add a project", exact: true })
      .getByRole("button", { name: "Open a folder", exact: true })
      .click();
    await page.getByRole("button", { name: "Choose in Finder…" }).click();
    await openSurface(page, "Files");
    await expect(page.locator(".checks-button")).toContainText("2 errors", {
      timeout: 30000,
    });
    expect(
      (await page.evaluate(() => window.relay.bootstrap())).account,
    ).toBeNull();
    await page.locator(".checks-button").click();
    await expect(page.getByRole("dialog")).toContainText("missing");
    await expect(page.getByRole("dialog")).toContainText("number");
    await page
      .getByRole("button", { name: "Close dialog", exact: true })
      .click();
    await openInFileTree(page, reviewPath);
    const editor = page.getByRole("textbox", { name: reviewPath, exact: true });
    await expect(editor).toBeVisible();
    const call = editor
      .locator("span")
      .filter({ hasText: /^greet$/ })
      .last();
    await call.click({
      modifiers: [process.platform === "darwin" ? "Meta" : "Control"],
    });
    // The definition opens in the editor, in a tab of its own.
    await expect(
      page.getByRole("textbox", { name: "src/greeting.ts", exact: true }),
    ).toContainText("Hello,");
    await openInFileTree(page, reviewPath);
    await expect(editor).toBeVisible();
    await editor.press(
      (process.platform === "darwin" ? "Meta" : "Control") + "+End",
    );
    await editor.pressSequentially("// Keep my unsaved edit");
    // Closing the panel over an unsaved edit doesn't lose it.
    await panelToggle(page).click();
    await expect(editor).toBeHidden();
    await panelToggle(page).click();
    await expect(editor).toContainText("Keep my unsaved edit");
    await app.evaluate(({ app }) =>
      app.emit(
        "open-url",
        { preventDefault() {} },
        "relay://open?url=" +
          encodeURIComponent(
            "https://gitea.example.invalid/Web/web-store/pulls/7",
          ),
      ),
    );
    // The link opens its page; with Gitea off, that asks for GitHub's login.
    await expect(
      page.getByRole("heading", { name: "Sign in to GitHub", exact: true }),
    ).toBeVisible();
    expect(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((w) => !relaySeen(w)),
      ),
    ).toBe(true);
  } finally {
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = () => 1;
      })
      .catch(() => {});
    await app.close();
    await rm(repo.root, { recursive: true, force: true });
    await rm(data, { recursive: true, force: true });
  }
});
