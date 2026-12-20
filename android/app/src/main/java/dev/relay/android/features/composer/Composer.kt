package dev.relay.android.features.composer

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import dev.relay.android.features.composer.logic.agentName
import dev.relay.android.features.composer.logic.coldCompactTokens
import dev.relay.android.features.composer.logic.composeSend
import dev.relay.android.features.composer.logic.contextAgent
import dev.relay.android.features.composer.logic.latestContext
import dev.relay.android.features.composer.logic.mainConversation
import dev.relay.android.features.composer.logic.sentSettings
import dev.relay.android.features.composer.logic.switchAgent
import dev.relay.android.features.composer.logic.takesOver
import dev.relay.android.features.composer.logic.threadCost
import dev.relay.android.lib.navigation.LocalNavigator
import dev.relay.android.lib.navigation.Route
import dev.relay.android.remote.Bridge
import dev.relay.android.remote.Remote
import dev.relay.android.remote.drafts.Sends
import dev.relay.android.remote.model.ChatMessage
import dev.relay.android.remote.client.LinkState
import dev.relay.android.remote.model.ModelChoice
import dev.relay.android.remote.model.ProjectChatSend
import dev.relay.android.remote.model.RemoteChat
import dev.relay.android.remote.model.ResumeSettings
import dev.relay.android.remote.outbox.outboxLink
import dev.relay.android.ui.ConfirmDialog
import dev.relay.android.ui.LocalToasts
import dev.relay.android.ui.Tone
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch

/**
 * The thread's composer (the composer half of mobile/src/screens/Thread.tsx):
 * it starts from what the thread last sent, warns before another agent takes
 * over, and sends through the outbox. [rootId] makes it a side conversation's.
 */
@Composable
fun Composer(
    remote: Remote,
    chatId: String,
    state: ComposerState,
    modifier: Modifier = Modifier,
    rootId: String? = null,
    /** Model, permissions, plan and usage in the screen's header ([ComposerState.line]) instead of the composer. */
    settingsUp: Boolean = false,
) {
    val appContext = LocalContext.current
    val outbox = remember { Sends.outbox(appContext.filesDir) }
    val navigator = LocalNavigator.current
    val toasts = LocalToasts.current
    val scope = rememberCoroutineScope()
    val computer by remote.active.collectAsState()
    val status by remote.status.collectAsState()
    val client by remote.client.collectAsState()
    val overview by remote.overview.collectAsState()
    val queued by outbox.items.collectAsState()

    // The screen's copy when it follows the thread itself; otherwise the composer does.
    val followed by produceState<RemoteChat?>(null, chatId, state.screenFollows) {
        if (!state.screenFollows) remote.chat(chatId).collect { value = it }
    }
    val chat = if (state.screenFollows) state.chat else followed
    val summary = overview?.chats?.find { it.id == chatId }
    val all = chat?.messages.orEmpty()
    val listed = remember(all, rootId) { if (rootId != null) sideConversation(all, rootId) else mainConversation(all) }
    val holder = remember(listed, rootId) { contextAgent(listed, rootId) }
    val outgoing = queued.filter { it.computer == computer && it.chatId == chatId }

    val startsOn = lastThreadSettings(chat, listed, rootId, holder)
        ?: outgoing.lastOrNull { it.send.parentId == rootId }?.let {
            SentThreadSettings(it.send.id, sentSettings(it.send))
        }
    val picks = rememberThreadSettings(computer, chatId, rootId, startsOn)
    val settings = picks.settings
    LaunchedEffect(picks, chat != null, settings == null, client) {
        val cl = client ?: return@LaunchedEffect
        if (chat == null || settings != null) return@LaunchedEffect
        runCatching { cl.desktopNewThread().first }.onSuccess { defaults ->
            // With no saved model, keep the conversation's agent rather than another thread's.
            picks.start(if (holder != null) switchAgent(defaults, holder).copy(
                choice = ModelChoice(""), contextWindow = null,
            ) else defaults)
        }
    }

    val running = if (rootId != null) listed.any { it.status == "streaming" } else chat?.running ?: summary?.running ?: false
    val projectId = chat?.projectId ?: summary?.projectId ?: MadeHere.of(chatId)?.projectId
    val draftKey = if (rootId != null) "$chatId:$rootId" else chatId
    val where = chat?.let { if (it.worktree?.path != null) "${it.projectId}/$chatId" else it.projectId }

    var asking by remember { mutableStateOf<Pair<String, CompletableDeferred<Boolean>>?>(null) }
    suspend fun confirmSwitch(to: String): Boolean {
        if (!takesOver(to, holder)) return true
        val answer = CompletableDeferred<Boolean>()
        asking = to to answer
        return answer.await()
    }

    var compacting by remember { mutableStateOf<Pair<Long, CompletableDeferred<Boolean?>>?>(null) }
    /** `message` as it goes: compacting first or not when its cache went cold, null when the question was put away. */
    suspend fun withCompactPick(message: ProjectChatSend): ProjectChatSend? {
        if ((overview?.bridge ?: 0) < Bridge.COLD_COMPACT) return message
        // A /btw thread's own session never compacts.
        val sideThread = rootId != null && all.find { it.id == rootId }?.side == true
        val queueWaiting = chat?.queue.orEmpty().isNotEmpty() || chat?.queuePaused == true ||
            outgoing.any { it.send.parentId == rootId }
        if (sideThread) return message
        val tokens = coldCompactTokens(listed, holder, message, queueWaiting, System.currentTimeMillis()) ?: return message
        val answer = CompletableDeferred<Boolean?>()
        compacting = tokens to answer
        val compact = answer.await() ?: return null
        return message.copy(compact = compact)
    }

    val handle = remember { ComposerHandle() }
    state.handle = handle
    SideEffect { state.settings = settings }
    state.setSettings = picks::pick
    state.confirmSwitch = ::confirmSwitch

    val accounts = rememberThreadAccounts(remote, AccountTarget.Thread(chatId, summary?.accounts.orEmpty()))

    val using = settings ?: return
    if (projectId == null) return
    ComposerCore(
        remote = remote,
        projectId = projectId,
        settings = using,
        onSettings = picks::pick,
        running = running,
        modifier = modifier,
        handle = handle,
        placeholder = if (rootId != null) "Reply" else null,
        disabled = status.state != LinkState.Online,
        context = latestContext(listed),
        cost = chat?.cost ?: threadCost(all),
        draftKey = draftKey,
        settingsUp = settingsUp,
        accounts = accounts,
        onStop = {
            scope.launch {
                runCatching { client?.cancelChat(chatId) ?: error("Not connected") }
                    .onFailure { toasts.show("Couldn't stop it", it.message ?: "Stop may still go through", tone = Tone.Destructive) }
            }
        },
        onCommand = { name, args ->
            val cl = client
            if (chat == null || where == null || cl == null) RunResult.Failed("Wait for the thread to load.")
            else when (name) {
                "changes" -> RunResult.Done.also { navigator.push(Route.Changes(where)) }
                "files" -> RunResult.Done.also { navigator.push(Route.Files(where)) }
                "new", "clear" -> RunResult.Done.also { navigator.push(Route.NewThread(projectId = chat.projectId)) }
                "compact" -> runCatching { cl.compactChat(chatId, rootId, args) }
                    .fold({ RunResult.Done }, { RunResult.Failed(it.message ?: it.toString()) })
                "reload" -> runCatching { cl.reloadChatSession(chatId) }
                    .fold({ RunResult.Done }, { RunResult.Failed(it.message ?: it.toString()) })
                else -> RunResult.Failed("Open that one on your computer for now.")
            }
        },
        onSend = send@{ composed ->
            val pc = computer ?: error("Pick a computer first.")
            // `/btw` asks beside the conversation, as in the desktop's composer.
            val side = rootId == null && btw.containsMatchIn(composed.body)
            if (!side && !confirmSwitch(composed.settings.provider)) return@send false
            val drafted = composeSend(
                composed.settings,
                if (side) composed.body.replaceFirst(btwPrefix, "") else composed.body,
                id = composed.attempt.id,
                parentId = rootId,
                side = side,
                delivery = composed.attempt.delivery,
                sendAt = composed.attempt.sendAt,
                images = composed.images.map { it.pasted() },
            )
            val message = withCompactPick(drafted) ?: return@send false
            picks.noteSent(message.id)
            state.onSent()
            outbox.deliver(outboxLink(client), pc, chatId, message, if (composed.held) draftKey else null, composed.files)
            true
        },
    )

    asking?.let { (to, answer) ->
        val from = agentName(holder ?: to)
        val next = agentName(to)
        fun close(go: Boolean) {
            asking = null
            answer.complete(go)
        }
        ConfirmDialog(
            title = "Switch to $next?",
            message = "$from has been working in this thread. $next cannot see its session, tool results, or the files it read.\n\n" +
                "$from will write a handoff note first. $next continues from that note and the recent messages, so expect some context to be lost.",
            confirmText = "Switch to $next",
            cancelText = "Keep $from",
            onConfirm = { close(true) },
            onDismiss = { close(false) },
        )
    }

    compacting?.let { (tokens, answer) ->
        fun close(compact: Boolean?) {
            compacting = null
            answer.complete(compact)
        }
        CompactFirstDialog(holder ?: using.provider, tokens, onPick = ::close, onDismiss = { close(null) })
    }
}

private val btw = Regex("^/btw\\s", RegexOption.IGNORE_CASE)
private val btwPrefix = Regex("^/btw\\s+", RegexOption.IGNORE_CASE)

/** A side conversation: its root and every reply that leads back to it (mobile's chat-state). */
private fun sideConversation(messages: List<ChatMessage>, rootId: String): List<ChatMessage> {
    val byId = messages.associateBy { it.id }
    fun rootOf(m: ChatMessage): String? {
        val seen = HashSet<String>()
        var at = m
        while (at.parentId != null && seen.add(at.id)) at = byId[at.parentId] ?: break
        return at.id.takeIf { at !== m }
    }
    return messages.filter { it.id == rootId || (it.parentId != null && rootOf(it) == rootId) }
}

/**
 * What the thread screen does with its composer: quote into it, put a
 * taken-back send back, focus it, read and set its settings. With
 * [screenFollows] the screen hands over the thread it already follows as
 * [chat], so the composer doesn't fetch it a second time.
 */
class ComposerState(val screenFollows: Boolean = false) {
    internal var handle: ComposerHandle? by mutableStateOf(null)
    /** What it sends with, once it's up; for a header that holds the settings. */
    val line: ComposerLine? get() = handle?.line
    fun openSettings() { handle?.openSettings() }
    /** The plan's limits once the composer is up; the thread floats them as rings. */
    val usage: ComposerUsage? get() = handle?.usage
    fun openUsage() { handle?.openUsage() }
    fun quote(markdown: String) { handle?.quote(markdown) }
    /** Puts [back] after the draft and returns its undo; throws when it won't fit or the composer isn't up. */
    fun restore(back: Returned): () -> Unit =
        (handle ?: throw IllegalStateException("The composer isn't ready yet.")).restore(back)
    /** A page's relay.compose(): its text in place of what it put in before. */
    fun compose(text: String, earlier: String?) { handle?.compose(text, earlier) }
    fun focus() { handle?.focus() }
    /** The composer's settings on agent `to`, with the model it kept for it (the plan go-ahead uses it). */
    fun settingsOn(to: String): ResumeSettings? = handle?.settingsOn(to)
    /** Called as a message goes, before it's out: the screen scrolls to the bottom. */
    var onSent: () -> Unit = {}
    var chat: RemoteChat? by mutableStateOf(null)
    /** What the composer sends with, once it knows. */
    var settings: ResumeSettings? by mutableStateOf(null)
        internal set
    var setSettings: (ResumeSettings) -> Unit = {}
        internal set
    /** Asks before agent `to` takes over from the one holding the conversation; true to go ahead. */
    var confirmSwitch: suspend (to: String) -> Boolean = { true }
        internal set
}
