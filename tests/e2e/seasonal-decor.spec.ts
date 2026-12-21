import {
  test,
  expect,
  _electron as electron,
  relayEnv,
  type Page,
} from "../fixtures/electron";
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
import { execFileSync } from "node:child_process";
import { fakeCli, pathWith } from "../fixtures/fake-cli";

/** Moves the page to `day`, as if its window was left open until then. */
async function goTo(page: Page, day: string) {
  await page.clock.setFixedTime(new Date(`${day}T12:00:00`));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

test("the composer dresses for the day, and the × and Settings undress it", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relay-season-")));
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  const data = join(root, "data");
  await mkdir(repo);
  await mkdir(bin);
  await writeFile(join(repo, "README.md"), "Sample project");
  execFileSync("git", ["init", "-q", repo]);
  await fakeCli(
    join(bin, "codex"),
    await readFile(resolve("tests/fixtures/room-agent.cjs"), "utf8"),
  );
  const env = relayEnv();
  const app = await electron.launch({
    env: { ...env, ...pathWith(env, bin), RELAY_TEST_DATA: data },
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
    const input = page.getByLabel("Message project");
    const composer = page.locator(".project-composer");
    const wearing = (decoration: string) =>
      page.locator(`[data-decoration="${decoration}"]`);
    const anything = page.locator("[data-decoration]");

    await goTo(page, "2026-11-30");
    await input.fill("keep this draft");
    await expect(anything).toHaveCount(0);
    const plain = await composer.boundingBox();

    await goTo(page, "2026-12-01");
    await expect(wearing("snow")).toBeVisible();
    expect(await composer.boundingBox()).toEqual(plain);
    // The part outside the composer lies right around it.
    const outer = await page.locator(".seasonal-over").boundingBox();
    expect(outer!.x).toBeCloseTo(plain!.x - 16, 0);
    expect(outer!.y).toBeCloseTo(plain!.y - 16, 0);
    expect(outer!.width).toBeCloseTo(plain!.width + 32, 0);

    // Each has its days.
    await goTo(page, "2026-12-31");
    await expect(wearing("fuse")).toBeVisible();
    await expect(wearing("snow")).toHaveCount(0);
    await goTo(page, "2027-01-01");
    await expect(wearing("frost")).toBeVisible();
    await goTo(page, "2027-02-01");
    await expect(anything).toHaveCount(0);

    // The × turns them all off, and leaves the draft alone.
    await goTo(page, "2027-01-15");
    await page.getByLabel("Turn off seasonal decorations").click();
    await expect(anything).toHaveCount(0);
    await expect(input).toContainText("keep this draft");
    await goTo(page, "2027-12-01");
    await expect(anything).toHaveCount(0);
    const settings = () =>
      // Not there until the first thing is saved.
      readFile(join(data, "config", "settings.json"), "utf8").catch(() => "");
    await expect.poll(settings).toContain('"seasonalDecorations": false');

    // Settings turns them back on.
    await page.getByRole("button", { name: "Open settings" }).click();
    await page.getByPlaceholder("Search settings").fill("fireworks");
    await page
      .getByRole("button", { name: "Open Seasonal decorations in Appearance" })
      .click();
    const setting = page.getByRole("switch", { name: "Seasonal decorations" });
    await expect(setting).not.toBeChecked();
    await setting.click();
    await expect(wearing("snow")).toHaveCount(1);
    await expect.poll(settings).not.toContain("seasonalDecorations");
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
