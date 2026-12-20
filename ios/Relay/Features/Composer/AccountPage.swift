import RelayRemote
import SwiftUI

/// The accounts the agent can run on, each with its plan and how much of its tightest limit
/// is left. A thread switches from its next turn; New keeps the pick for the next new threads.
struct AccountPage: View {
    /// Nil for new threads.
    let chatId: String?
    let provider: String
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colors) private var colors

    private var list: [AgentAccount] { connection.accounts?.of(provider) ?? [] }

    var body: some View {
        let current = connection.shownAccount(chatId, provider)
        Form {
            Section {
                ForEach(list) { account in
                    let checked = account.id == current
                    // A signed-out account can't run; signing in happens on the computer.
                    let usable = account.signedIn != false
                    Button {
                        if !checked { Task { await connection.pickAccount(chatId, provider, account.id) } }
                        dismiss()
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(account.label).foregroundStyle(usable ? colors.foreground : colors.muted)
                                let hint = accountHint(account, leftPercent: left(account))
                                if !hint.isEmpty {
                                    Text(hint).font(.footnote).foregroundStyle(colors.muted)
                                }
                            }
                            Spacer(minLength: 8)
                            if checked {
                                Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(Color.accentColor)
                            }
                        }
                        .contentShape(.rect)
                    }
                    .disabled(!usable)
                    .accessibilityAddTraits(checked ? .isSelected : [])
                }
            } footer: {
                Text(chatId == nil
                    ? "New threads start on it, here and on your computer."
                    : "Runs this thread on it from its next turn.")
            }
            .cardRow()
        }
        .relayBackground()
        .navigationTitle("\(agentName(provider)) account")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await withTaskGroup(of: Void.self) { group in
                for account in list where account.signedIn != false {
                    group.addTask { await connection.loadUsage(provider, account: account.id) }
                }
            }
        }
    }

    private func left(_ account: AgentAccount) -> Int? {
        usageMeters(connection.usage[usageKey(provider, account.id)], now: nowMs()).map(\.leftPercent).min()
    }
}
