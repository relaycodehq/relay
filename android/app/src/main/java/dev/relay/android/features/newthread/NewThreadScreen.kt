package dev.relay.android.features.newthread

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.unit.Dp
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.relay.android.features.composer.ComposerCore
import dev.relay.android.features.composer.ComposerHandle
import dev.relay.android.features.composer.ComposerSaves
import dev.relay.android.features.composer.SavedNewThread
import dev.relay.android.features.composer.UnsentDrafts
import dev.relay.android.features.composer.Made
import dev.relay.android.features.composer.MadeHere
import dev.relay.android.features.composer.Composed
import dev.relay.android.features.composer.createScratch
import dev.relay.android.features.composer.desktopNewThread
import dev.relay.android.features.composer.logic.NewThreadModel
import dev.relay.android.features.composer.logic.NewThreadModels
import dev.relay.android.features.composer.logic.asideNeedsAnswer
import dev.relay.android.features.composer.logic.composeSend
import dev.relay.android.features.composer.logic.newThreadSettings
import dev.relay.android.features.composer.logic.promptTitle
import dev.relay.android.features.composer.logic.relayCommand
import dev.relay.android.features.composer.logic.sameModel
import dev.relay.android.features.composer.AccountTarget
import dev.relay.android.features.composer.rememberThreadAccounts
import dev.relay.android.features.composer.saveNewThreadAgent
import dev.relay.android.features.composer.saveNewThreadModel
import dev.relay.android.features.composer.saveNewThreadRuntimeMode
import dev.relay.android.lib.navigation.LocalNavigator
import dev.relay.android.lib.navigation.Route
import dev.relay.android.lib.navigation.backAction
import dev.relay.android.remote.Bridge
import dev.relay.android.remote.model.ProjectChatSend
import dev.relay.android.remote.Remote
import dev.relay.android.remote.model.RemoteProject
import dev.relay.android.remote.client.LinkState
import dev.relay.android.remote.client.RemoteClient
import dev.relay.android.remote.client.createProjectChat
import dev.relay.android.remote.client.sendDraft
import dev.relay.android.remote.client.sendProjectChat
import dev.relay.android.remote.drafts.Sends
import dev.relay.android.remote.drafts.newDraftProject
import dev.relay.android.remote.drafts.scratchDraftKey
import dev.relay.android.remote.model.ResumeSettings
import dev.relay.android.remote.outbox.ThreadToMake
import dev.relay.android.remote.outbox.outboxLink
import dev.relay.android.remote.client.uploadFile
import dev.relay.android.remote.files.FILES_NEED_UPDATE
import dev.relay.android.remote.files.FileSink
import dev.relay.android.remote.files.bodyWithFiles
import dev.relay.android.remote.files.deleteCopies
import dev.relay.android.remote.files.uploadAll
import dev.relay.android.lib.navigation.ComposerStart
import dev.relay.android.lib.navigation.NEW_THREAD_MORPH
import dev.relay.android.lib.navigation.NextComposerOpening
import dev.relay.android.ui.keepsToastsAbove
import dev.relay.android.ui.screenSettled
import dev.relay.android.ui.sharedBox
import dev.relay.android.ui.theme.RelayTheme
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.launch
import java.util.UUID

/**
 * mobile/src/app/new.tsx: starts a thread the way the desktop's new-thread
 * composer does, then opens it. The composer has the keyboard from the start,
 * on the project used last; the project and workspace are picked in sheets
 * from the line over it.
 */
@Composable
fun NewThreadScreen(
    route: Route.NewThread,
    remote: Remote,
    /** How a project's badge shows; plain initials unless the app hands in one with icons. */
    projectBadge: (@Composable (RemoteProject, Dp) -> Unit)? = null,
) {
    val active by remote.active.collectAsState()
    val provided = projectBadge?.let { arrayOf(LocalProjectBadge provides it) }.orEmpty()
    CompositionLocalProvider(*provided) {
        key(active) { NewThreadComposer(route, remote, active) }
    }
}

@Composable
private fun NewThreadComposer(route: Route.NewThread, remote: Remote, active: String?) {
    val appContext = LocalContext.current
    val drafts = remember { Sends.drafts(appContext.filesDir) }
    val outbox = remember { Sends.outbox(appContext.filesDir) }
    val navigator = LocalNavigator.current
    val keyboard = LocalSoftwareKeyboardController.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    val status by remote.status.collectAsState()
    val client by remote.client.collectAsState()
    val overview by remote.overview.collectAsState()
    val online = status.state == LinkState.Online
    val asked = remember(route) { Asked(route.projectId, route.scratch) }

    // Settled once, so a thread moving on the computer doesn't swap the project under a thumb.
    var picked by remember { mutableStateOf(startingWhere(overview, asked)) }
    val available = availableWhere(picked, overview, asked)
    if (picked != available) picked = available
    val projects = projectsByUse(overview?.projects.orEmpty(), overview?.listed.orEmpty())
    val chosen = projects.find { it.id == picked }
    val recent = if (chosen == null) emptyList()
    else overview?.listed.orEmpty().filter { it.projectId == chosen.id && !chatSettled(it) }.take(5)

    // The desktop's New chat: an unused Scratchpad folder, or a fresh one. One
    // ask per screen, shared with a send that comes before its answer; after a
    // failure only a send or a tap asks again, as each ask may make a folder.
    var scratchId by remember { mutableStateOf<String?>(null) }
    var scratchError by remember { mutableStateOf<String?>(null) }
    var scratchAsk by remember { mutableStateOf<Deferred<String>?>(null) }
    fun askScratch(): Deferred<String> {
        scratchAsk?.let { return it }
        val answer = CompletableDeferred<String>()
        scratchAsk = answer
        scope.launch {
            runCatching { (client ?: error("Not connected to your computer.")).createScratch() }
                .onSuccess { scratchId = it; scratchError = null; answer.complete(it) }
                .onFailure {
                    scratchAsk = null
                    scratchError = it.message ?: it.toString()
                    answer.completeExceptionally(Exception(scratchError))
                }
        }
        return answer
    }
    var askedScratch by remember { mutableStateOf(false) }
    LaunchedEffect(picked, online) {
        if (picked != SCRATCH || !online || askedScratch) return@LaunchedEffect
        askedScratch = true
        askScratch()
    }
    val projectId = if (picked == SCRATCH) scratchId else picked

    // Each project's new thread keeps a draft of its own, shared with the computer;
    // one picked from the list, maybe started there, opens as it is.
    fun keyFor(where: Where?): String? {
        if (active == null || where == null) return null
        if (where == SCRATCH) return scratchDraftKey
        val opened = route.draftKey
        if (opened != null && newDraftProject(opened) == where) {
            drafts.pickNewThread(active, where, opened)
            return opened
        }
        return drafts.newThreadKey(active, where)
    }
    val draftKey = remember(picked, active) { keyFor(picked) }
    fun pick(next: Where) {
        val to = keyFor(next)
        // What's written follows the new thread to the project picked for it.
        if (active != null && draftKey != null && to != null && to != draftKey) {
            drafts.move(active, draftKey, to)
            UnsentDrafts.move(active, draftKey, to)
        }
        picked = next
    }
    val draftWorkspace by produceState(
        if (active != null && draftKey != null) drafts.workspace(active, draftKey) else null, active, draftKey,
    ) {
        if (active == null || draftKey == null) return@produceState
        drafts.keyChanges.collect { if (it == "$active\n$draftKey") value = drafts.workspace(active, draftKey) }
    }

    // Each project starts where its settings say; a pick here holds for it.
    val workspaces = remember { mutableStateMapOf<String, String>() }
    val workspace = picked?.let { workspaces[it] } ?: draftWorkspace ?: chosen?.workspace ?: "checkout"

    // The composer is there at once, on what the computer said last time; its
    // answer replaces that unless a pick here came first.
    val saves = remember { ComposerSaves.of(appContext.cacheDir) }
    val saved = remember { LastNewThread.of(active) }
    var settings by remember { mutableStateOf(saved?.first ?: newThreadSettings(null)) }
    var models by remember { mutableStateOf<NewThreadModels>(saved?.second.orEmpty()) }
    var chose by remember { mutableStateOf(false) }
    var askedDesktop by remember { mutableStateOf(false) }
    var answered by remember { mutableStateOf(false) }
    // A cold start has nothing in memory: the copy saved last time stands in until the computer answers.
    LaunchedEffect(active) {
        if (saved != null || active == null) return@LaunchedEffect
        val disk = saves.newThread(active) ?: return@LaunchedEffect
        LastNewThread.save(active, disk.settings, disk.models)
        if (answered) return@LaunchedEffect
        if (!chose) settings = disk.settings
        models = disk.models
    }
    LaunchedEffect(online, client) {
        // Offline, each of its calls would fall back to a default.
        val cl = client
        if (!online || cl == null || askedDesktop) return@LaunchedEffect
        askedDesktop = true
        try {
            val (s, m) = cl.desktopNewThread()
            if (!chose) settings = s
            models = m
            answered = true
            LastNewThread.save(active, s, m)
            active?.let { saves.saveNewThread(it, SavedNewThread(s, m)) }
        } catch (e: Exception) {
            askedDesktop = false
            throw e
        }
    }

    var sheet by remember { mutableStateOf<WhereSheet?>(null) }
    fun open(chatId: String) {
        // Only while this screen is on top: a send that finishes after leaving stays put.
        if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
        keyboard?.hide()
        navigator.replace(Route.Thread(chatId))
    }

    // A thread made for a scheduled message that then failed to go, used again on the next try.
    var made by remember { mutableStateOf<Pair<String, Made>?>(null) }
    val accounts = rememberThreadAccounts(remote, AccountTarget.NewThreads)
    fun messageOf(out: Composed): ProjectChatSend {
        val send = composeSend(
            out.settings, out.body,
            id = out.attempt.id,
            sendAt = out.attempt.sendAt,
            images = out.images.map { it.pasted() },
        )
        // Named here too, as the pick may still be on its way to the computer.
        val account = send.to?.takeIf { it != "message" }?.let(accounts::of)
        return send.copy(account = account)
    }
    fun workspaceToSend() = if (chosen == null || chosen.plain == true) null else workspace

    // A plain message to a computer that takes a thread id from the phone opens at once,
    // however slow the link: the outbox makes the thread and sends it.
    fun opensAtOnce(out: Composed, where: String): Boolean {
        val namesThreads = (overview?.bridge ?: 0) >= Bridge.PHONE_THREAD_ID
        val scheduled = out.attempt.sendAt != null
        val startedByComputer = out.held && draftKey != null
        val scratchToMake = where == SCRATCH
        return namesThreads && !scheduled && !startedByComputer && !scratchToMake
    }

    fun startFromOutbox(out: Composed, where: String, computer: String): Boolean {
        val threadId = UUID.randomUUID().toString()
        val send = messageOf(out)
        val thread = ThreadToMake(where, workspaceToSend())
        outbox.deliver(outboxLink(client), computer, threadId, send, files = out.files, make = thread)
        MadeHere.add(Made(threadId, where, promptTitle(send.body)))
        open(threadId)
        return true
    }

    suspend fun start(out: Composed): Boolean {
        if (relayCommand(out.body)?.name == "btw") error(asideNeedsAnswer)
        val where0 = picked ?: error("Wait for your computer to list its projects.")
        val pc = active ?: error("Pick a computer first.")
        if (opensAtOnce(out, where0)) return startFromOutbox(out, where0, pc)
        val cl: RemoteClient = client ?: error("Not connected to your computer.")
        fun message() = messageOf(out)
        // These go straight to the computer, not through the outbox, so their files go up first.
        suspend fun direct(): ProjectChatSend {
            if (out.files.isEmpty()) return message()
            if (!cl.supports(Bridge.FILES)) error(FILES_NEED_UPDATE)
            val up = uploadAll(FileSink(cl::uploadFile), out.files, pc)
            return message().let { it.copy(body = bodyWithFiles(it.body, up.map { f -> f.path!! })) }
        }
        // Started on the computer with a screenshot or a branch of its own: the computer starts it.
        if (out.held && draftKey != null) {
            val sent = cl.sendDraft(draftKey, null, direct())
            deleteCopies(out.files)
            scope.launch { runCatching { remote.refresh() } }
            open(sent.chatId)
            return true
        }
        val where = if (where0 == SCRATCH) askScratch().await() else where0
        val space = workspaceToSend()
        val key = "$where:${space ?: ""}"
        val chat = made?.takeIf { it.first == key }?.second
            ?: cl.createProjectChat(where, space).let { Made(it.id, where, it.title) }
        made = key to chat
        val send = message()
        // A scheduled message goes to the desktop's queue, which the thread
        // shows; through the outbox it would also sit there as a pending send.
        // A plain one follows the thread, as making a worktree or carrying
        // images over a slow link can take a while.
        if (out.attempt.sendAt != null) {
            cl.sendProjectChat(chat.id, direct())
            deleteCopies(out.files)
        } else outbox.deliver(outboxLink(cl), pc, chat.id, send, files = out.files)
        made = null
        // Titled as the desktop titles it once the message is in.
        MadeHere.add(chat.copy(title = if (out.attempt.sendAt != null) chat.title else promptTitle(send.body)))
        scope.launch { runCatching { remote.refresh() } }
        open(chat.id)
        return true
    }

    val composer = remember { ComposerHandle() }
    val opening = remember { NextComposerOpening.take() }
    val start = opening.start
    val rise = rememberComposerRise(opening)
    // A sheet, or the keyboard of a composer that came from nowhere, waits for the screen to be in.
    val settled = screenSettled()
    LaunchedEffect(settled) {
        if (!settled) return@LaunchedEffect
        when (start) {
            ComposerStart.Type -> {}
            ComposerStart.Attach -> composer.openAttach()
            ComposerStart.Dictate -> composer.dictate()
        }
    }

    NewThreadFrame(navigator.backAction, rise.floor) {
        NewThreadIntro(
            project = chosen,
            picked = picked,
            scratchError = if (picked == SCRATCH) scratchError else null,
            recent = recent,
            onRetryScratch = { askScratch() },
            onOpenRecent = { open(it.id) },
            modifier = Modifier.weight(1f).then(rise.introInPlace),
        )
        ComposerCore(
            remote = remote,
            projectId = projectId.orEmpty(),
            settings = settings,
            onSettings = { s: ResumeSettings ->
                // The next new thread, here or on the desktop, starts on it too.
                // Compare before the screen applies this pick and the coroutine runs.
                val agentChanged = s.provider != settings.provider
                val modelChanged = !sameModel(NewThreadModel(s.choice, s.contextWindow), NewThreadModel(settings.choice, settings.contextWindow))
                val accessChanged = s.runtimeMode != settings.runtimeMode
                val cl = client
                if (cl != null) scope.launch {
                    runCatching {
                        if (agentChanged) cl.saveNewThreadAgent(s.provider)
                        if (agentChanged || modelChanged) {
                            cl.saveNewThreadModel(s.provider, NewThreadModel(s.choice, s.contextWindow))
                        }
                        if (accessChanged && (overview?.bridge ?: 0) >= Bridge.READ_ONLY_MODE) {
                            cl.saveNewThreadRuntimeMode(s.runtimeMode)
                        }
                    }
                }
                chose = true
                settings = s
            },
            running = false,
            modifier = Modifier.fillMaxWidth().keepsToastsAbove(),
            disabled = !online,
            collapsed = rise.waiting,
            placeholder = if (picked == SCRATCH) "Ask anything" else "Message",
            onSend = ::start,
            draftKey = draftKey,
            sendTarget = "${picked.orEmpty()}:$workspace",
            remembered = models,
            accounts = accounts,
            handle = composer,
            autoFocus = start == ComposerStart.Type && (rise.inPlace || settled),
            // Going in it starts where Home's pill stands, so only the way back has a path to travel.
            boxModifier = if (rise.landed) Modifier.sharedBox(NEW_THREAD_MORPH, RelayTheme.shapes.composer) else Modifier,
            above = { WhereLine(chosen, picked, workspace, onOpen = { sheet = it }) },
        )
    }
    WhereSheets(
        open = sheet,
        projects = projects,
        picked = picked,
        workspace = workspace,
        onPick = ::pick,
        onWorkspace = { next ->
            picked?.let { workspaces[it] = next }
            if (active != null && draftKey != null && picked != SCRATCH) drafts.edit(active, draftKey) { it.copy(workspace = next) }
        },
        onClose = { sheet = null },
    )
}
