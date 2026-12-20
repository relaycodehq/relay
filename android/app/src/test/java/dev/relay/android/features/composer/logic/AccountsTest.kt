package dev.relay.android.features.composer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AccountsTest {
    private val usual = AgentAccount("claude", "default", "Personal", system = true, plan = "Max")
    private val work = AgentAccount("claude", "work", "Work", plan = "Pro")
    private val state = AgentAccounts(listOf(usual, work, AgentAccount("codex", "default", "Codex")), mapOf("claude" to "default", "codex" to "default"))

    @Test fun `a thread runs on the account it pinned`() {
        assertEquals("work", state.threadAccount("claude", "work"))
    }

    @Test fun `a removed or missing pin falls back to the account in use`() {
        assertEquals("default", state.threadAccount("claude", "gone"))
        assertEquals("default", state.threadAccount("claude", null))
    }

    @Test fun `agents without accounts have none`() {
        assertNull(state.threadAccount("opencode", "work"))
        assertFalse(state.several("opencode"))
    }

    @Test fun `only agents with two or more accounts offer a choice`() {
        assertTrue(state.several("claude"))
        assertFalse(state.several("codex"))
    }

    @Test fun `a pick shows until the computer says something else`() {
        val pick = AccountPick("work", over = "default")
        assertEquals("work", state.shownAccount("claude", null, pick))
        // The switch landed: the computer's word is the pick's.
        assertEquals("work", state.shownAccount("claude", "work", pick))
        // Picked while it ran on Work, then switched back to Personal on the computer: the newer word wins.
        assertEquals("default", state.shownAccount("claude", "default", AccountPick("work", over = "work")))
    }

    @Test fun `a pick of an account that went away shows the computer's`() {
        assertEquals("default", state.shownAccount("claude", null, AccountPick("gone", over = "default")))
    }

    @Test fun `the hint names the plan and the tightest limit, or that it's signed out`() {
        assertEquals("Max · 40% left", accountHint(usual, 40))
        assertEquals("Pro", accountHint(work, null))
        assertEquals("Signed out", accountHint(work.copy(signedIn = false), 40))
    }
}
