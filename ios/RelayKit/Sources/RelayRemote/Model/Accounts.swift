import Foundation

// shared/agent-accounts.ts: the sign-ins each agent can run on, as the desktop lists them.

public struct AgentAccount: Codable, Sendable, Equatable, Identifiable {
    public var provider: String
    public var id: String
    public var label: String
    public var system: Bool?
    public var signedIn: Bool?
    public var email: String?
    /// The subscription, e.g. Max or Plus.
    public var plan: String?

    public init(
        provider: String, id: String, label: String, system: Bool? = nil, signedIn: Bool? = nil, email: String? = nil,
        plan: String? = nil
    ) {
        self.provider = provider
        self.id = id
        self.label = label
        self.system = system
        self.signedIn = signedIn
        self.email = email
        self.plan = plan
    }
}

public struct AgentAccounts: Codable, Sendable, Equatable {
    /// In the order the user put each agent's accounts.
    public var accounts: [AgentAccount]
    /// The account new threads start on, per agent.
    public var inUse: [String: String]

    public init(accounts: [AgentAccount], inUse: [String: String]) {
        self.accounts = accounts
        self.inUse = inUse
    }

    public func of(_ provider: String) -> [AgentAccount] { accounts.filter { $0.provider == provider } }

    /// More than one account to choose between.
    public func several(_ provider: String) -> Bool { hasAccounts(provider) && of(provider).count > 1 }

    /// The account a thread runs `provider` on: the one it pinned, while it still exists, else the one in use.
    public func threadAccount(_ provider: String, pinned: String?) -> String? {
        guard hasAccounts(provider) else { return nil }
        if let pinned, of(provider).contains(where: { $0.id == pinned }) { return pinned }
        return inUse[provider]
    }

    /// The account to show for `provider`: a pick still on its way, else what the computer says
    /// (`pinned`, or the one in use).
    public func shownAccount(_ provider: String, pinned: String?, pick: AccountPick?) -> String? {
        let now = threadAccount(provider, pinned: pinned)
        guard let pick, pick.over == now, of(provider).contains(where: { $0.id == pick.id }) else { return now }
        return pick.id
    }
}

/// A pick on the phone, made while the computer said `over`; it shows until the computer says something else.
public struct AccountPick: Equatable, Sendable {
    public var id: String
    public var over: String?

    public init(id: String, over: String?) {
        self.id = id
        self.over = over
    }
}

private let accountProviders: Set<String> = ["claude", "codex", "antigravity"]

public func hasAccounts(_ provider: String) -> Bool { accountProviders.contains(provider) }

/// "Max · 40% left", the tightest limit; "Signed out" says why it won't run.
public func accountHint(_ account: AgentAccount, leftPercent: Int?) -> String {
    if account.signedIn == false { return "Signed out" }
    return [account.plan, leftPercent.map { "\($0)% left" }].compactMap { $0 }.joined(separator: " · ")
}

/// Where the plan limits of `provider` are kept: per account once one is named.
public func usageKey(_ provider: String, _ account: String?) -> String {
    account.map { "\(provider):\($0)" } ?? provider
}

public extension RemoteClient {
    /// From `Bridge.accounts`.
    func agentAccounts() async throws -> AgentAccounts {
        try await desktop("agentAccounts").decode()
    }

    /// Runs the thread's `provider` on `account` from its next turn; from `Bridge.accounts`.
    func setThreadAccount(_ chatId: String, provider: String, account: String) async throws {
        _ = try await desktop("setThreadAccount", [.string(chatId), .string(provider), .string(account)])
    }

    /// The account new threads start on, here and on the computer; from `Bridge.accounts`.
    func useAgentAccount(provider: String, account: String) async throws {
        _ = try await desktop("useAgentAccount", [.string(provider), .string(account)])
    }
}
