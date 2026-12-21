# Antigravity in Relay

Relay downloads Google's native Antigravity CLI (`agy`) and runs it via
`agy acp`. The shared ACP transport owns connections, sessions, cancellation
and streaming; provider-specific behavior lives in
`electron/agents/antigravity/`.

## Install and launch

Relay fetches releases from Google's CLI auto-updater manifests
(`antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests`),
checks the SHA-512, and only accepts downloads under
`storage.googleapis.com/antigravity-public/antigravity-cli/`. The older
`agy_acp_server.(par|exe)` bundle is ignored.

Every launch runs:

```text
<binary> acp --gemini-dir <home> --app-data-dir antigravity-acp
```

with two env vars set for all profiles:

- `AGY_CLI_DISABLE_AUTO_UPDATE="true"` (the CLI ignores `"1"` in `agy usage`
  and would still self-update under live sessions).
- `AGY_CLI_FORCE_FILE_TOKEN_STORAGE="1"` (so concurrent processes don't
  clobber a shared Keychain item while renewing an expired token).

## Model discovery

Relay sends `clientInfo.name: "relay"` in `initialize`. The old
`clientInfo.name: "zed"` workaround for Antigravity ACP 1.4.1's allowlist was
removed when Relay switched to the native CLI (`7bae379da`). In Relay's
`1.5.17` replay (`tests/fixtures/replays/antigravity/simple/01.jsonl`),
`clientInfo.name: "relay"` receives Gemini, Claude and GPT models.

## Supported workflows

- **Questions:** Native fixed-choice prompts arrive on
  `session/request_permission` with `interaction_` tool-call IDs. They use
  Relay's question cards even in Full access, preserve the server's
  `optionId` values, and set `allowCustomAnswer: false` on desktop, iPhone and
  Android.
- **Plan mode and checklists:** Plan mode prepends `/plan` while keeping the
  ACP mode at `default`. Besides standard ACP `plan` updates, Relay converts
  completed `update_steps` tool calls into the `antigravity-plan` checklist
  row.
- **Manual compaction:** Relay compacts in place by sending `/compact`. While
  compacting, permission requests are denied, tool calls fail the turn, and
  pre-compaction `usage_update` context sizes are ignored until the next turn.
- **Subagents and commands:** Relay tracks `invoke_subagent` calls in
  `AntigravitySubagents` with `canStop: false` and an explicit unknown
  post-start state (ACP doesn't report child progress or individual stops).
  `/swarm` is advertised by the CLI as a command, but Relay does not parse
  `swarm` tool calls and ACP provides no swarm board or roster API.
- **Skills and command escaping:** Relay merges `available_commands_update`
  (separating Antigravity's built-in commands from skills) with skills read
  from disk when the CLI hasn't listed them for the current folder. Built-in
  command names in prompt text get a word joiner after the slash (`/\u2060`)
  so quoting them doesn't accidentally invoke them.
- **Audio, MCP, errors and metrics:**
  - When `promptCapabilities.audio` is false, audio clips fall back to a
    `read_file` instruction whose read permission is auto-allowed.
  - `mcp_<server>_<tool>` and `call_mcp_tool` calls are unwrapped for display
    and approval titles. `initialize.ts` still ORs `takesHttpMcp: true` for
    older CLIs that didn't advertise HTTP MCP.
  - Plain-text `⚠ STATUS (code N): ...` replies and quota-related `refusal`
    stops map to failures or `usageLimit` errors, preferring
    `quotaResetTimeStamp`, `quotaResetDelay` or `Resets in …` over short
    `retryDelay` hints when quota is exhausted.
  - `TextSpeed` estimates output tokens/s while text streams (skipping turns
    that start subagents), and Gemini models get a 1h implicit prompt-cache
    TTL hint.
- **Helper jobs:** Run in a temporary workspace without Relay's MCP tools,
  with `readOnly: true` and a 3min deadline. Profiles with global
  `hooks.json` or non-empty `mcp_config.json` entries are refused before
  startup because those can run before permission callbacks. Tool permissions
  are denied, tool calls fail the turn, the temp cwd must stay empty, and the
  helper's session database/`.meta` and `brain/<id>` folder are deleted only
  after confirming the session ran in that temp cwd.

## Accounts and sign-in

The default account keeps `GEMINI_HOME` (normally `~/.gemini`). Extra accounts
live under Relay's `agent-accounts/antigravity/<id>`, strip ambient Google
credential env vars, and link `config`, `antigravity-cli/skills`,
`conversations` and `brain` while keeping their own `settings.json` and
`antigravity-oauth-token`.

Google sign-in uses `agy acp --login` with a pasted authorization code
(`startCodeLogin` in `electron/agents/antigravity/login.ts`), because the
CLI's own ACP sign-in page stays blank since 1.6.0.

Threads pin their chosen account. Credential revisions hash `settings.json`
together with a fingerprint of the refresh token (falling back to the access
token), so hourly access-token renewals don't restart live thread processes.

## Quotas

Relay reads Antigravity quotas through `agy usage --json` (CLI `1.5.22` and
newer) instead of calling internal Cloud Code endpoints directly.

Because `agy usage` ignores `GEMINI_HOME` and reads
`$HOME/.gemini/antigravity-cli`, Relay gives each account a private
`usage-home` under its Antigravity data folder. Reads on the same account
are serialized (`oneAtATime`): each check copies the profile's OAuth token
with file storage enabled and auto-updates off, runs the CLI, and deletes the
copy afterward. Keeping `usage-home` lets the CLI reuse its installation ID
without touching `~/.gemini/antigravity-cli`; leftover copies from a crash
are removed at startup by `sweepAntigravityUsageTokens`.

Gemini (`gemini-`) and Claude & GPT (`3p-`) quotas stay separate:

- The composer ring tracks the picked model's pool while its popup lists
  every pool.
- On the Usage page, "Room left now" (`src/features/usage/room/room.ts`)
  splits pools into separate columns.
- Account bars (`src/features/accounts/AccountBars.tsx`) use the pool with
  the most headroom, so one spent pool doesn't mark the whole account out.
- Only `5h` and `weekly` buckets appear. A disabled `5h` bucket whose weekly
  bucket is active is reported as 0% left until the weekly reset. Untouched
  buckets with no valid reset (or Unix epoch) leave reset unset.

Readings are cached for 5min (`60s` for empty results) and cleared on
sign-in, sign-out, account changes, or a CLI update. If the saved login
changes mid-read, the check retries once or discards the stale result. Usage
checks never delete saved Google credentials or API keys.

## Protocol state and verification

A live unauthenticated `initialize` probe of installed **Antigravity ACP
Server `1.6.1`** with `clientInfo.name: "relay"` (empty temp `--gemini-dir`)
advertised:

- `protocolVersion: 1`, `loadSession: true`, `auth.logout`
- `promptCapabilities`: `image`, `audio`, `embeddedContext`
- `sessionCapabilities`: `resume`, `close`, `load`, `list`,
  `additionalDirectories`, `fork`
- `mcpCapabilities`: `http: true`
- `_meta.antigravity`: `tier`, `systemPrompt.append`, `autoReview`,
  `turnUsage`
- `authMethods` (without terminal auth capability): `oauth-personal`,
  `gemini-api-key`, `agent-platform`

Compared with Relay's recorded `1.5.17` replay (`simple/01.jsonl`), `1.6.1`
added `promptCapabilities.audio`, `sessionCapabilities.fork`,
`mcpCapabilities.http`, and `_meta.antigravity.autoReview`/`turnUsage`, and
no longer listed `oauth-business`. Authenticated `session/new` models and
commands on `1.6.1` were not re-probed here.

Relay currently leaves `session/fork`, `_meta.antigravity` flags, and any
structured swarm integration unused.

Tests covering this integration:

- Unit: `electron/agents/antigravity/*.test.ts`,
  `electron/agents/acp/run.test.ts`, `electron/agents/acp/profiles.test.ts`,
  `electron/agents/accounts/profiles.test.ts`,
  `src/features/accounts/AccountBars.test.ts`,
  `src/features/usage/room/room.test.ts`
- Desktop E2E: `tests/e2e/antigravity.spec.ts`
- Phone: `ios/RelayKit/Tests/RelayRemoteTests/AntigravityTests.swift`,
  `android/app/src/test/java/dev/relay/android/features/composer/logic/AntigravityTest.kt`
