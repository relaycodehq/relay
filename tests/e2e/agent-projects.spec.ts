import { screenshot } from "../fixtures/screenshot";
import {
  relayEnv,
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from "../fixtures/electron";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  realpath,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { fakeCli, pathWith } from "../fixtures/fake-cli";

function repository(path: string) {
  execFileSync("git", ["init", "-q", "-b", "main", path]);
  execFileSync("git", [
    "-C",
    path,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "Initial",
  ]);
}

/**
 * Has the thread's agent call one of Relay's tools, and resolves to its
 * answer: the first words after this message. A started thread reporting
 * back lands in the same thread, as a steer that moves the rest of a
 * running answer below it, or as a turn of its own after it.
 */
async function callTool(page: Page, tool: string, input: unknown) {
  const said = `fixture relay ${tool} ${JSON.stringify(input)}`;
  // The same call can be made twice, so this one is told apart by its place.
  const sent = page
    .getByRole("article", { name: "Your message" })
    .filter({ hasText: said });
  const before = await sent.count();
  await page.getByLabel("Message project").fill(said);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(sent).toHaveCount(before + 1);
  return async () => {
    const after = sent
      .nth(before)
      .locator('xpath=following::article[@aria-label="codex answer"]');
    const firstWords = async () =>
      (await after.locator(".markdown").allInnerTexts())
        .map((text) => text.trim())
        .find(Boolean) ?? "";
    // No Stop button can also be the gap between that answer and a report's,
    // so it has words first, then is read again once nothing runs.
    await expect.poll(firstWords, { timeout: 15000 }).not.toBe("");
    await expect(
      page.getByRole("button", { name: "Stop answer", exact: true }),
    ).toHaveCount(0, { timeout: 15000 });
    return firstWords();
  };
}

test("an agent adds a project only through the user, then starts and messages threads there", async () => {
  test.setTimeout(120000);
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "relay-agent-projects-")),
  );
  const bin = join(root, "bin"),
    lead = join(root, "lead-app"),
    site = join(root, "relay-site");
  let app: ElectronApplication | undefined;
  try {
    await mkdir(bin);
    const script = await readFile(
      resolve("tests/fixtures/room-agent.cjs"),
      "utf8",
    );
    for (const name of ["codex", "claude"])
      await fakeCli(join(bin, name), script);
    for (const folder of [lead, site]) {
      await mkdir(folder);
      repository(folder);
      await writeFile(join(folder, "README.md"), "# Fixture\n");
    }
    const env = relayEnv();
    app = await electron.launch({
      env: {
        ...env,
        ...pathWith(env, bin),
        RELAY_TEST_DATA: join(root, "data"),
      },
    });
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [folder],
      });
    }, lead);
    await page.evaluate(() => window.relay.addProject());
    await page.reload();
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
    });
    // In full access, which new threads no longer start on, so each card
    // below shows that it doesn't let the agent past the user. The tools come
    // with the thread's first session, so it's picked before that.
    const mode = page.getByRole("combobox", {
      name: "Runtime mode",
      exact: true,
    });
    await mode.click();
    await page.getByRole("option", { name: /Full access/ }).click();
    await expect(mode).toHaveText("Full access");

    const listed = JSON.parse(
      await (
        await callTool(page, "list_projects", {})
      )(),
    );
    expect(listed).toEqual([
      expect.objectContaining({ folder: lead, git: true, current: true }),
    ]);

    // Refused before anyone is asked. The app's home is the one the test
    // launch gives it, not this process's.
    const home = await (
      await callTool(page, "add_project", {
        folder: join(root, "data", "home"),
      })
    )();
    expect(home).toBe("That's the user's home folder.");
    await expect(
      page.getByRole("region", { name: /to Relay as a project/ }),
    ).toHaveCount(0);

    // Full access or not, adding a folder waits on the user, path first.
    const added = await callTool(page, "add_project", { folder: site });
    const card = page.getByRole("region", {
      name: "Add “relay-site” to Relay as a project?",
    });
    await expect(card).toBeVisible();
    await expect(card).toContainText(site);
    await card.getByRole("button", { name: /^Add “relay-site”/ }).click();
    await expect(card).toContainText(
      "Agents in its threads can read and change everything in this folder.",
    );
    await expect(
      card.getByRole("button", { name: "Always", exact: true }),
    ).toHaveCount(0);
    await expect(
      card.getByRole("button", { name: "Decline", exact: true }),
    ).toBeVisible();
    await screenshot(page, { path: "test-results/agent-add-project.png" });
    await card.getByRole("button", { name: "Allow", exact: true }).click();
    const project = JSON.parse(await added());
    expect(project).toMatchObject({ folder: site, git: true });
    await expect(
      page.getByRole("button", {
        name: `New thread in ${project.name}`,
        exact: true,
      }),
    ).toBeVisible({ timeout: 10000 });

    // Threads in another project ask too, though the lead has full access.
    const started = await callTool(page, "start_threads", {
      project: project.id,
      threads: [{ prompt: "fixture echo: Site thread done." }],
    });
    const start = page.getByRole("region", {
      name: `Start 1 thread in “${project.name}”?`,
    });
    await expect(start).toBeVisible();
    await start.getByRole("button", { name: /^Start 1 thread/ }).click();
    await expect(start).toContainText(`In ${site}, with full access`);
    // The prompt is part of what is approved, so it shows without scrolling.
    expect(
      await start
        .locator("pre")
        .evaluate((el) => el.scrollHeight <= el.clientHeight),
    ).toBe(true);
    await screenshot(page, { path: "test-results/agent-start-elsewhere.png" });
    await expect(
      start.getByRole("button", { name: "Always", exact: true }),
    ).toBeVisible();
    await start.getByRole("button", { name: "Allow", exact: true }).click();
    expect(await started()).toMatch(/^Started 1 threads/);
    const [child] = JSON.parse(
      await (
        await callTool(page, "list_threads", {})
      )(),
    );
    expect(child).toMatchObject({ project: project.name });

    // Once let only that through; Always lets it drive any thread from now on.
    const sent = await callTool(page, "send_to_thread", {
      id: child.id,
      message: "fixture echo: Again.",
    });
    const send = page.getByRole("region", {
      name: new RegExp(`in “${project.name}”\\?$`),
    });
    await expect(send).toBeVisible({ timeout: 15000 });
    await send.getByRole("button", { name: /^Send to/ }).click();
    await expect(send).toContainText(
      "Always lets every thread's agent start, message, stop and settle any thread",
    );
    await send.getByRole("button", { name: "Always", exact: true }).click();
    expect(await sent()).toBe("Sent.");
    // Idle again first, or the next one queues behind its answer.
    await (
      await callTool(page, "wait_for_threads", {
        ids: [child.id],
        timeoutSeconds: 30,
      })
    )();
    const again = await (
      await callTool(page, "send_to_thread", {
        id: child.id,
        message: "fixture echo: Once more.",
      })
    )();
    expect(again).toBe("Sent.");
    await (
      await callTool(page, "start_threads", {
        detached: true,
        threads: [{ prompt: "fixture echo: Own thread done." }],
      })
    )();
    // Not the lead's: neither listed under it nor started by it.
    const all: { id: string; you?: true; startedBy?: string }[] = JSON.parse(
      await (
        await callTool(page, "find_threads", {})
      )(),
    );
    const own = all.find((t) => !t.you && !t.startedBy)!;
    expect(own).toBeDefined();
    await (
      await callTool(page, "wait_for_threads", {
        ids: [own.id],
        timeoutSeconds: 30,
      })
    )();
    expect(
      await (
        await callTool(page, "settle_thread", { id: own.id })
      )(),
    ).toBe("Settled.");
    await expect(page.getByRole("region", { name: /\?$/ })).toHaveCount(0);

    // Taken back from Settings → Threads, it asks again.
    await page
      .getByRole("button", { name: "Open settings", exact: true })
      .click();
    const settings = page.getByRole("region", {
      name: "Settings",
      exact: true,
    });
    await settings
      .getByRole("navigation", { name: "Settings categories" })
      .getByRole("button", { name: "Threads", exact: true })
      .click();
    const driveSwitch = settings.getByRole("switch", {
      name: "Let agents drive other threads",
    });
    await expect(driveSwitch).toBeChecked();
    await driveSwitch.click();
    await expect(driveSwitch).not.toBeChecked();
    await settings.getByRole("button", { name: "Back to app" }).click();
    const stopped = await callTool(page, "stop_thread", { id: own.id });
    const stop = page.getByRole("region", { name: /^Stop “.*”\?$/ });
    await expect(stop).toBeVisible({ timeout: 15000 });
    await stop.getByRole("button", { name: "Decline", exact: true }).click();
    expect(await stopped()).toMatch(/^The user didn't let you stop it/);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true });
  }
});
