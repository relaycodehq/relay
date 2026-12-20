package dev.relay.android.features.composer.logic

import kotlinx.serialization.Serializable

// shared/agent-accounts.ts: the sign-ins each agent can run on, as the desktop lists them.

@Serializable
data class AgentAccount(
    val provider: String,
    val id: String,
    val label: String,
    val system: Boolean = false,
    val signedIn: Boolean = true,
    val email: String? = null,
    /** The subscription, e.g. Max or Plus. */
    val plan: String? = null,
)

@Serializable
data class AgentAccounts(
    /** In the order the user put each agent's accounts. */
    val accounts: List<AgentAccount> = emptyList(),
    /** The account new threads start on, per agent. */
    val inUse: Map<String, String> = emptyMap(),
)

private val accountProviders = setOf("claude", "codex", "antigravity")

fun hasAccounts(provider: String) = provider in accountProviders

fun AgentAccounts.of(provider: String) = accounts.filter { it.provider == provider }

/** More than one account to choose between. */
fun AgentAccounts.several(provider: String) = hasAccounts(provider) && of(provider).size > 1

/** The account a thread runs [provider] on: the one it pinned, while it still exists, else the one in use. */
fun AgentAccounts.threadAccount(provider: String, pinned: String?): String? {
    if (!hasAccounts(provider)) return null
    return pinned?.takeIf { id -> of(provider).any { it.id == id } } ?: inUse[provider]
}

/** A pick on the phone, made while the computer said [over]; it shows until the computer says something else. */
data class AccountPick(val id: String, val over: String?)

/** The account to show for [provider]: a pick still on its way, else what the computer says ([pinned] or the one in use). */
fun AgentAccounts.shownAccount(provider: String, pinned: String?, pick: AccountPick?): String? {
    val now = threadAccount(provider, pinned)
    val pending = pick?.takeIf { it.over == now && of(provider).any { a -> a.id == it.id } }
    return pending?.id ?: now
}

/** "Max · 40% left", the tightest limit; "Signed out" says why it won't run. */
fun accountHint(account: AgentAccount, leftPercent: Int?): String {
    if (!account.signedIn) return "Signed out"
    return listOfNotNull(account.plan, leftPercent?.let { "$it% left" }).joinToString(" · ")
}
