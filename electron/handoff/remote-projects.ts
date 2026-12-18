// Projects whose folder is on a paired computer (`Project.computer`): adding
// one from that computer's folders, and the calls about the project itself,
// rather than one of its threads, that run there, its shells among them.
// Its threads go there as live handoffs do; see Handoffs.sendHome.
import {
  forwardedArgs,
  handoffHereOnlyMethods,
  remoteProjectMethods,
  type RemoteProjectMethod,
} from "../../shared/handoff";
import type { AgentProvider, UsageProvider } from "../../shared/agents";
import {
  providerUsageSchema,
  type ProviderUsage,
} from "../../shared/provider-usage";
import { onComputerMessage, type Project } from "../../shared/projects";
import type {
  ComputerCallMethod,
  ComputerFolders,
  TerminalOp,
} from "../../shared/remote";
import {
  computerAddingMethods,
  computerUsageBridge,
  projectSessionsBridge,
  secretAlwaysBridge,
  remoteAddingBridge,
} from "../../shared/remote";
import {
  terminalSessionPickSchema,
  type TerminalSessionPick,
} from "../../shared/terminal-sessions";
import { draftTerminalKey, terminalSlotKey } from "../../shared/terminals";
import type { SavedSecrets } from "../../shared/secret-request";
import type { Api } from "../../shared/types";
import type { Projects } from "../projects/projects";
import type { Computers } from "./computers";
import { RemoteShells } from "./remote-shells";
import { errorMessage } from "../../shared/error-message";

const projectMethods = new Set<string>(remoteProjectMethods);
const hereOnlyMethods = new Set<string>(handoffHereOnlyMethods);

/** The terminal calls about a shell already open, and what the computer it runs on calls them. */
const shellOps = new Map<string, TerminalOp>([
  ["writeTerminal", "write"],
  ["resizeTerminal", "resize"],
  ["ackTerminal", "ack"],
  ["closeTerminal", "close"],
  ["prefillTerminal", "prefill"],
  ["prefillSignIn", "prefillSignIn"],
]);

/**
 * What the sidebar asks of every project at launch: a WSL distribution asleep
 * isn't woken for it, and gets the last answer, or this.
 */
const whileAsleep = new Map<string, unknown>([["projectIcon", null]]);
const addingMethods = new Set<string>(computerAddingMethods);

/** Project calls an older Relay refuses, and the bridge that brought them. */
const projectCallBridges = new Map<string, number>([
  ["terminalSessions", projectSessionsBridge],
  ["projectSecrets", secretAlwaysBridge],
  ["forgetProjectSecret", secretAlwaysBridge],
]);

type Client = Awaited<ReturnType<Computers["connected"]>>;
/** What a Relay from before `remoteProjectsBridge` answers a call it doesn't know. */
const unknownCall = (e: unknown) =>
  errorMessage(e) === "Phones can't do that." ||
  errorMessage(e) === "Computers can't do that.";

export class RemoteProjects {
  private shells: RemoteShells;
  /** The last answers to `whileAsleep` calls, by method and project. */
  private answered = new Map<string, unknown>();
  /** The bridge each connection's Relay speaks, once one was needed; an older one may update, so it's asked again. */
  private bridges = new WeakMap<Client, number>();

  constructor(
    private computers: Computers,
    private projects: Projects,
    /** Carries on a saved session of a project there, in a thread followed from here. */
    private resumeThere?: (
      project: Project,
      pick: TerminalSessionPick,
    ) => ReturnType<Api["continueTerminalSession"]>,
  ) {
    this.shells = new RemoteShells(computers, (id, run) => this.call(id, run));
  }

  /** The folders in `dir` on the computer, `~` its home folder. */
  folders(computerId: string, dir: string): Promise<ComputerFolders> {
    return this.call(computerId, (client) =>
      client.call("computerFolders", dir),
    );
  }

  /** Adds the folder on the computer as a project there, and here as one that lives there. */
  async add(computerId: string, path: string) {
    const { id, name } = this.computers.get(computerId);
    const remote = await this.call(computerId, (client) =>
      client.call("computerAddProject", path),
    );
    return this.projects.addRemote(
      { id, name },
      {
        id: remote.id,
        name: remote.name,
        path: remote.folder ?? path,
        plain: remote.plain,
      },
    );
  }

  /** Keep a newly created project here with the identity of its actual computer. */
  adopt(computerId: string, project: Project) {
    const { id, name } = this.computers.get(computerId);
    return this.projects.addRemote({ id, name }, project);
  }

  async clone(computerId: string, url: string, into: string) {
    const answer = await this.call(computerId, async (client) => {
      await this.requireAdding(client);
      return client.call("cloneProject", url, into);
    });
    if (!answer.done) return answer;
    const { id, name } = this.computers.get(computerId);
    return {
      done: true as const,
      project: await this.projects.addRemote(
        { id, name },
        {
          id: answer.project.id,
          name: answer.project.name,
          path: answer.project.folder!,
          plain: answer.project.plain,
        },
      ),
    };
  }

  /** An agent's models as the computer's own copy of it lists them. */
  agentModels(computerId: string, provider: AgentProvider) {
    return this.ask(computerId, "agentModels", provider) as ReturnType<
      Api["agentModels"]
    >;
  }

  /**
   * An agent's plan limits as the computer reads them, for the account the
   * thread (`threadId`, by its id there) runs on, or the one in use there.
   * Its saved resets are left out: spending one here would spend this
   * computer's.
   */
  async providerUsage(
    computerId: string,
    provider: UsageProvider,
    force: boolean,
    threadId?: string,
  ): Promise<ProviderUsage> {
    const usage = await this.call(computerId, async (client) => {
      if (!(await this.speaks(client, computerUsageBridge))) return undefined;
      return client.call("computerCall", "providerUsage", [
        provider,
        force,
        ...(threadId ? [threadId] : []),
      ]);
    });
    if (!usage)
      return {
        provider,
        windows: [],
        message: "Update Relay on the other computer to see its limits",
      };
    // A newer Relay there may say more than this one knows.
    return { ...providerUsageSchema.strip().parse(usage), resets: null };
  }

  /** One of `computerCallMethods`, as the computer answers it for itself. */
  ask<M extends ComputerCallMethod>(
    computerId: string,
    method: M,
    ...args: Parameters<Api[M]>
  ) {
    return this.call(computerId, async (client) => {
      if (addingMethods.has(method)) await this.requireAdding(client);
      return client.call("computerCall", method, args);
    }) as ReturnType<Api[M]>;
  }

  private requireAdding(client: Client) {
    return this.requireBridge(
      client,
      remoteAddingBridge,
      "Update Relay on the other computer in Settings → Computers, then try again.",
    );
  }

  private async requireBridge(client: Client, bridge: number, problem: string) {
    if (!(await this.speaks(client, bridge))) throw new Error(problem);
  }

  /** Whether the computer's Relay is new enough for what `bridge` added. */
  private async speaks(client: Client, bridge: number) {
    if ((this.bridges.get(client) ?? 0) >= bridge) return true;
    const info = await client.call("computerInfo");
    if (info.bridge < bridge) return false;
    this.bridges.set(client, info.bridge);
    return true;
  }

  /** Whether the call is about a project on another computer, by its id. */
  forwards(method: string, args: unknown[]) {
    if (shellOps.has(method)) return this.shells.has(String(args[0]));
    if (
      method !== "openTerminal" &&
      method !== "adoptTerminal" &&
      method !== "continueTerminalSession" &&
      !projectMethods.has(method) &&
      !hereOnlyMethods.has(method) &&
      method !== "watchWorkingTree"
    )
      return false;
    return !!this.projectIn(args[0]);
  }

  /**
   * Runs the call on the project there. One that opens its folder here is
   * refused; watching it here stops watching whatever was shown before
   * (`unwatch`), as the folder there isn't watched from here yet.
   */
  async forward(method: string, args: unknown[], unwatch: () => unknown) {
    const op = shellOps.get(method);
    if (op) return this.shells.run(op, String(args[0]), args.slice(1));
    const project = this.projectIn(args[0]);
    if (!project?.computer)
      throw new Error("This project is on this computer.");
    if (method === "openTerminal") return this.openShell(project, args);
    if (method === "adoptTerminal")
      return this.shells.adopt(
        project.computer.id,
        draftTerminalKey(project.id),
        String(args[1]),
      );
    if (method === "watchWorkingTree") return unwatch();
    if (method === "continueTerminalSession") return this.resume(project, args);
    if (hereOnlyMethods.has(method))
      throw new Error(onComputerMessage(project));
    const { id, projectId, name } = project.computer;
    const kept = whileAsleep.has(method) && `${method}:${project.id}`;
    if (kept && this.computers.asleep(id))
      return this.answered.has(kept)
        ? this.answered.get(kept)
        : whileAsleep.get(method);
    const answer = await this.call(id, async (client) => {
      const bridge = projectCallBridges.get(method);
      if (bridge)
        await this.requireBridge(
          client,
          bridge,
          `Update Relay on ${name} in Settings → Computers, then try again.`,
        );
      return client.call(
        "projectCall",
        projectId,
        method as RemoteProjectMethod,
        forwardedArgs(args),
      );
    });
    if (kept) this.answered.set(kept, answer);
    // The list is that computer's; the settings here say so.
    if (method === "projectSecrets")
      return { ...(answer as SavedSecrets), computer: name };
    return answer;
  }

  /** `/resume` in a project there: the session goes on in its checkout, as a worktree here can't hold its files. */
  private resume(project: Project, args: unknown[]) {
    const [, pick, workspace] = args;
    if (workspace === "worktree")
      throw new Error(
        `A session on ${project.computer!.name} goes on in its checkout: pick Current checkout first.`,
      );
    if (!this.resumeThere) throw new Error(onComputerMessage(project));
    return this.resumeThere(project, terminalSessionPickSchema.parse(pick));
  }

  /** Opens the thread's shell in the project's folder there, as `openTerminal` would here. */
  private openShell(project: Project, args: unknown[]) {
    const [, chatId, size, fresh, slot] = args;
    const key = terminalSlotKey(
      typeof chatId === "string" ? chatId : draftTerminalKey(project.id),
      typeof slot === "string" ? slot : "",
    );
    const { id, projectId } = project.computer!;
    return this.shells.open(
      id,
      projectId,
      key,
      size as { cols: number; rows: number },
      fresh === true,
    );
  }

  /** The project a project id or its checkout's workspace id names, when it lives elsewhere. */
  private projectIn(first: unknown): Project | undefined {
    // A thread's workspace id goes with the thread, as a live handoff's.
    if (typeof first !== "string" || first.includes("/")) return undefined;
    try {
      const project = this.projects.get(first);
      return project.computer ? project : undefined;
    } catch {
      return undefined;
    }
  }

  private async call<T>(
    computerId: string,
    run: (client: Client) => Promise<T>,
  ): Promise<T> {
    const { name } = this.computers.get(computerId);
    // Connecting, as when Relay just started, it waits a little for it.
    const status = this.computers.status(computerId);
    // A WSL distribution WSL stopped: connected() says so, and how to start it.
    const stopped = this.computers
      .list()
      .some((c) => c.id === computerId && c.stopped);
    if (!stopped && (status === "offline" || status === "denied"))
      throw new Error(`${name} is offline.`);
    const client = await this.computers.connected(computerId);
    try {
      return await run(client);
    } catch (e) {
      if (unknownCall(e))
        throw new Error(
          `${name} runs an older Relay. Update it from Settings → Computers, then try again.`,
        );
      throw e;
    }
  }
}
