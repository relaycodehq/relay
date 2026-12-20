package dev.relay.android.features.composer

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.relay.android.features.composer.logic.AccountPick
import dev.relay.android.features.composer.logic.AgentAccounts
import dev.relay.android.features.composer.logic.accountHint
import dev.relay.android.features.composer.logic.of
import dev.relay.android.features.composer.logic.presentWindow
import dev.relay.android.features.composer.logic.several
import dev.relay.android.features.composer.logic.shownAccount
import dev.relay.android.features.composer.logic.threadAccount
import dev.relay.android.remote.Bridge
import dev.relay.android.remote.client.LinkState
import dev.relay.android.remote.Remote
import dev.relay.android.remote.client.RemoteClient
import dev.relay.android.ui.Group
import dev.relay.android.ui.Icon
import dev.relay.android.ui.ListRow
import dev.relay.android.ui.Text
import dev.relay.android.ui.theme.RelayTheme
import io.github.lyxnx.compose.ui.tablericons.TablerIcons
import io.github.lyxnx.compose.ui.tablericons.outline.Check
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap

/** Whose account the composer picks: a thread's own, or the one new threads start on. */
sealed interface AccountTarget {
    /** [pinned] is what the thread's summary says each agent runs on. */
    data class Thread(val chatId: String, val pinned: Map<String, String>) : AccountTarget

    /** Kept on the computer, so the next new thread here or there starts on it too. */
    data object NewThreads : AccountTarget
}

/** The accounts each agent can run on here, and the one this composer's messages go out on. */
class ThreadAccounts(
    /** Null until the computer lists them, and on computers before Bridge.ACCOUNTS. */
    val state: AgentAccounts?,
    private val target: AccountTarget,
    private val picks: Map<String, AccountPick>,
    /** Why the last pick didn't stick. */
    val error: String?,
    val pick: (provider: String, id: String) -> Unit,
) {
    private fun pinned(provider: String) = (target as? AccountTarget.Thread)?.pinned?.get(provider)

    fun of(provider: String): String? = state?.shownAccount(provider, pinned(provider), picks[provider])

    /** More than one account to choose between. */
    fun offers(provider: String) = state?.several(provider) == true
}

/** The last accounts each computer listed, so the sheet opens with them. */
private val lastAccounts = ConcurrentHashMap<String, AgentAccounts>()

/**
 * Lists the accounts as the composer comes up, and sends a pick to the
 * computer at once: it shows straight away, stays until the computer says
 * otherwise, and goes back with an error when the computer refuses it.
 */
@Composable
fun rememberThreadAccounts(remote: Remote, target: AccountTarget): ThreadAccounts {
    val computer by remote.active.collectAsState()
    val client by remote.client.collectAsState()
    val status by remote.status.collectAsState()
    val overview by remote.overview.collectAsState()
    val online = status.state == LinkState.Online
    val supported = (overview?.bridge ?: 0) >= Bridge.ACCOUNTS
    val key = computer.orEmpty()
    var state by remember(key) { mutableStateOf(lastAccounts[key]) }
    suspend fun reload(from: RemoteClient) {
        runCatching { from.agentAccounts() }.onSuccess {
            lastAccounts[key] = it
            state = it
        }
    }
    LaunchedEffect(key, client, online, supported) {
        val cl = client
        if (supported && online && cl != null) reload(cl)
    }
    val chatId = (target as? AccountTarget.Thread)?.chatId
    var picks by remember(key, chatId) { mutableStateOf(emptyMap<String, AccountPick>()) }
    var error by remember(key, chatId) { mutableStateOf<String?>(null) }
    // Each agent's latest pick, so an older one failing leaves it be.
    val latest = remember(key, chatId) { mutableMapOf<String, Int>() }
    val scope = rememberCoroutineScope()
    val shown = state.takeIf { supported }
    return ThreadAccounts(shown, target, picks, error) pick@{ provider, id ->
        val cl = client ?: return@pick
        val listed = shown ?: return@pick
        val pinned = (target as? AccountTarget.Thread)?.pinned?.get(provider)
        error = null
        val request = (latest[provider] ?: 0) + 1
        latest[provider] = request
        picks = picks + (provider to AccountPick(id, over = listed.threadAccount(provider, pinned)))
        scope.launch {
            runCatching {
                when (target) {
                    is AccountTarget.Thread -> cl.setThreadAccount(target.chatId, provider, id)
                    AccountTarget.NewThreads -> {
                        cl.useAgentAccount(provider, id)
                        reload(cl)
                    }
                }
            }.onFailure { e ->
                if (latest[provider] != request) return@onFailure
                picks = picks - provider
                error = "Couldn't switch the account: ${e.message ?: e}"
            }
        }
    }
}

/** The model sheet's account rows for [provider]: each one's plan and how much of its tightest limit is left. */
@Composable
internal fun AccountRows(client: RemoteClient?, provider: String, accounts: ThreadAccounts) {
    val c = RelayTheme.colors
    val list = accounts.state?.of(provider).orEmpty()
    val current = accounts.of(provider)
    val left = remember(provider) { mutableStateMapOf<String, Int>() }
    LaunchedEffect(client, provider, list.map { it.id }) {
        if (client == null) return@LaunchedEffect
        list.filter { it.signedIn }.forEach { account ->
            launch {
                runCatching { client.providerUsage(provider, false, account.id) }.onSuccess { usage ->
                    val now = System.currentTimeMillis()
                    usage.windows.minOfOrNull { presentWindow(it, now, usage.activeHours).leftPercent }
                        ?.let { left[account.id] = it }
                }
            }
        }
    }
    Group(Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp), label = "Account") {
        list.forEach { account ->
            val checked = account.id == current
            item {
                ListRow(
                    account.label,
                    subtitle = accountHint(account, left[account.id]).takeIf { it.isNotEmpty() },
                    selected = checked,
                    titleColor = if (account.signedIn) c.ink else c.inkSoft,
                    trailing = if (checked) ({ Icon(TablerIcons.Outline.Check, null, tint = c.accent, size = 20.dp) }) else null,
                    // A signed-out account can't run; signing in happens on the computer.
                    onClick = if (account.signedIn && !checked) ({ accounts.pick(provider, account.id) }) else null,
                )
            }
        }
    }
    accounts.error?.let {
        Text(it, Modifier.padding(horizontal = 30.dp), style = RelayTheme.type.meta, color = c.danger)
    }
}
