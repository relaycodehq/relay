import Foundation
import RelayRemote

/// The agent accounts: which one each thread runs on, and the one new threads start on
/// (Android's ThreadAccounts.kt). A thread is nil for the new threads.
extension Connection {
    /// The computer lists its accounts and takes picks from a phone.
    var takesAccounts: Bool { (overview?.bridge ?? 0) >= Bridge.accounts }

    func loadAccounts() async {
        guard takesAccounts, let client, status.state == .online else { return }
        do {
            let listed = try await client.agentAccounts()
            if self.client === client { accounts = listed }
        } catch {
            log.error("Couldn't list the accounts: \(String(describing: error), privacy: .public)")
        }
    }

    /// More than one account for `provider` to choose between.
    func offersAccounts(_ provider: String) -> Bool { takesAccounts && accounts?.several(provider) == true }

    private func pinned(_ chatId: String?, _ provider: String) -> String? {
        guard let chatId else { return nil }
        return chats.first { $0.id == chatId }?.accounts?[provider]
    }

    /// The account the thread's messages go out on, or a new thread's; nil before the accounts are listed.
    func shownAccount(_ chatId: String?, _ provider: String) -> String? {
        guard takesAccounts, let accounts else { return nil }
        return accounts.shownAccount(provider, pinned: pinned(chatId, provider), pick: accountPicks[chatId ?? ""]?[provider])
    }

    func accountError(_ chatId: String?) -> String? { accountErrors[chatId ?? ""] }

    /// Shows at once and tells the computer: a thread switches from its next turn, and a pick for
    /// new threads is kept there, so the next one here or on the computer starts on it too.
    /// Goes back with an error when the computer refuses it.
    func pickAccount(_ chatId: String?, _ provider: String, _ id: String) async {
        guard let client, let accounts else { return }
        let key = chatId ?? ""
        let pick = AccountPick(id: id, over: accounts.threadAccount(provider, pinned: pinned(chatId, provider)))
        accountErrors[key] = nil
        accountPicks[key, default: [:]][provider] = pick
        do {
            if let chatId {
                try await client.setThreadAccount(chatId, provider: provider, account: id)
            } else {
                try await client.useAgentAccount(provider: provider, account: id)
                await loadAccounts()
            }
        } catch {
            // A newer pick for this agent keeps its own.
            guard accountPicks[key]?[provider] == pick else { return }
            accountPicks[key]?[provider] = nil
            accountErrors[key] = "Couldn't switch the account: \(error.localizedDescription)"
        }
    }

    /// A new thread's first message, on the account its composer shows: named in it too, as the
    /// pick may still be on its way to the computer. A note runs no agent.
    func startingSend(_ send: ProjectChatSend) -> ProjectChatSend {
        guard let to = send.to, to != "message" else { return send }
        var send = send
        send.account = shownAccount(nil, to)
        return send
    }
}
