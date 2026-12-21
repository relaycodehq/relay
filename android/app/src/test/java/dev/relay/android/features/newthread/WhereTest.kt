package dev.relay.android.features.newthread

import dev.relay.android.remote.drafts.DraftLink
import dev.relay.android.remote.drafts.DraftStore
import dev.relay.android.remote.drafts.scratchDraftKey
import dev.relay.android.remote.model.DraftWrite
import dev.relay.android.remote.model.RemoteOverview
import dev.relay.android.remote.model.RemoteProject
import dev.relay.android.remote.model.SharedDraft
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class WhereTest {
    private val pc = "computer-1"
    private val scratchProject = RemoteProject(id = "scratch-1", name = "Scratchpad", scratch = true, plain = true)
    private val relayProject = RemoteProject(id = "proj-relay", name = "Relay")

    private val noLink = object : DraftLink {
        override suspend fun save(write: DraftWrite): SharedDraft? = null
        override suspend fun other(key: String, drop: Boolean): SharedDraft? = null
    }

    private fun overview(vararg drafts: SharedDraft) = RemoteOverview(
        name = "Studio",
        bridge = 45,
        projects = listOf(scratchProject, relayProject),
        chats = emptyList(),
        drafts = drafts.toList(),
    )

    @Test fun `opening a Scratchpad draft keeps its key and text`() = runTest {
        val key = "new:scratch-1"
        val shared = SharedDraft(key, rev = 1, at = 1_000, by = "desktop", origin = "desktop", text = "help me make legs")
        val ov = overview(shared)
        val drafts = DraftStore(null, backgroundScope).also { it.online(pc, noLink, ov) }

        val where = startingWhere(ov, Asked(project = scratchProject.id))
        val openedScratch = openedScratchProject(ov, key)
        val resolved = newThreadDraftKey(drafts, pc, where, opened = key, openedScratch = openedScratch)

        assertEquals(SCRATCH, where)
        assertEquals(scratchProject.id, openedScratch)
        assertEquals(key, resolved)
        assertEquals("help me make legs", drafts.text(pc, resolved!!))
    }

    @Test fun `a fresh Scratchpad thread still uses the local scratch draft key`() = runTest {
        val ov = overview()
        val drafts = DraftStore(null, backgroundScope)

        val openedScratch = openedScratchProject(ov, draftKey = null)
        val resolved = newThreadDraftKey(drafts, pc, SCRATCH, opened = null, openedScratch = openedScratch)

        assertNull(openedScratch)
        assertEquals(scratchDraftKey, resolved)
    }

    @Test fun `switching away from an opened Scratchpad draft uses the picked project's slot`() = runTest {
        val key = "new:scratch-1:a1"
        val ov = overview()
        val drafts = DraftStore(null, backgroundScope)
        val openedScratch = openedScratchProject(ov, key)

        val inRelay = newThreadDraftKey(drafts, pc, relayProject.id, opened = key, openedScratch = openedScratch)
        val backInScratch = newThreadDraftKey(drafts, pc, SCRATCH, opened = key, openedScratch = openedScratch)

        assertNotEquals(key, inRelay)
        assertEquals(key, backInScratch)
    }

    @Test fun `a non-scratch draft does not resolve as an opened Scratchpad project`() = runTest {
        val key = "new:proj-relay"
        val ov = overview()
        val drafts = DraftStore(null, backgroundScope)

        val openedScratch = openedScratchProject(ov, key)

        assertNull(openedScratch)
        assertEquals(key, newThreadDraftKey(drafts, pc, relayProject.id, opened = key, openedScratch = openedScratch))
        assertEquals(scratchDraftKey, newThreadDraftKey(drafts, pc, SCRATCH, opened = key, openedScratch = openedScratch))
    }
}
