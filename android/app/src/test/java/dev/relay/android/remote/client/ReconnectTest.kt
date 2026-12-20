package dev.relay.android.remote.client

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val HOME = "192.168.1.2"
private const val TAILNET = "100.80.1.2"

/** Leaving home and coming back, on a clock that only moves when told. */
@OptIn(ExperimentalCoroutinesApi::class)
class ReconnectTest {
    private fun TestScope.computer(bridge: Int? = null) =
        if (bridge == null) StandInComputer({ testScheduler.currentTime })
        else StandInComputer({ testScheduler.currentTime }, bridge)

    private fun TestScope.started(computer: StandInComputer): RemoteClient {
        val client = RemoteClient(
            RemoteStart.Saved(computer.credentials(HOME, TAILNET)),
            sockets = computer,
            dispatcher = StandardTestDispatcher(testScheduler),
            now = { testScheduler.currentTime },
            warn = { message, error -> throw AssertionError(message, error) },
        )
        client.start()
        runCurrent()
        return client
    }

    private fun TestScope.end(client: RemoteClient) {
        client.close()
        runCurrent()
    }

    private val RemoteClient.online get() = status.value.state == LinkState.Online

    @Test fun `Tailscale coming up connects at once, wherever the attempts before it stood`() {
        val waits = (500L..120_000L step 500L).map { vpnAt ->
            var waited = 0L
            runTest {
                val computer = computer()
                val client = started(computer)
                advanceTimeBy(vpnAt)
                computer.reachable += TAILNET
                client.networkMoved()
                runCurrent()
                while (!client.online) advanceTimeBy(50).also { waited += 50 }
                assertEquals(TAILNET, client.route?.host)
                end(client)
            }
            waited
        }
        println("Reconnected after ${waits.min()} to ${waits.max()}ms, ${waits.size} moments tried")
        assertTrue("took up to ${waits.max()}ms", waits.max() <= 500)
    }

    @Test fun `a link the move killed is replaced within seconds`() = runTest {
        val computer = computer().apply { reachable += HOME }
        val client = started(computer)
        assertTrue(client.online)

        computer.cutOpenLines()
        computer.reachable -= HOME
        computer.reachable += TAILNET
        client.networkMoved()
        advanceTimeBy(7_000)
        assertTrue(client.online)
        assertEquals(TAILNET, client.route?.host)
        end(client)
    }

    @Test fun `a link that survives the move stays`() = runTest {
        val computer = computer().apply { reachable += HOME }
        val client = started(computer)
        client.networkMoved()
        advanceTimeBy(30_000)
        assertTrue(client.online)
        assertEquals(1, computer.dials.size)
        end(client)
    }

    @Test fun `a computer too old to be asked keeps its link`() = runTest {
        val computer = computer(bridge = 28).apply { reachable += HOME }
        val client = started(computer)
        client.networkMoved()
        advanceTimeBy(30_000)
        assertTrue(client.online)
        assertEquals(1, computer.dials.size)
        end(client)
    }

    @Test fun `a call under way gets its own time before the link is given up`() = runTest {
        val computer = computer().apply { reachable += HOME }
        val client = started(computer)
        computer.cutOpenLines()
        val call = launch { runCatching { client.call("overview") } }
        runCurrent()
        client.networkMoved()
        advanceTimeBy(10_000)
        assertTrue(client.online)
        advanceTimeBy(10_000)
        assertTrue(call.isCompleted)
        assertTrue(computer.dials.size > 1)
        end(client)
    }

    @Test fun `waking starts a hanging attempt over, but not one just begun`() = runTest {
        val computer = computer()
        val client = started(computer)
        advanceTimeBy(1_000)
        client.wake()
        runCurrent()
        assertEquals(listOf(HOME, TAILNET), computer.dials.map { it.host })

        advanceTimeBy(3_000)
        computer.reachable += HOME
        client.wake()
        runCurrent()
        assertTrue(client.online)
        end(client)
    }

    @Test fun `waking leaves an attempt the computer has answered to sign in`() = runTest {
        val computer = computer().apply {
            reachable += HOME
            slowToSignIn = true
        }
        val client = started(computer)
        advanceTimeBy(5_000)
        val before = computer.dials.size
        client.wake()
        runCurrent()
        assertEquals(before, computer.dials.size)
        end(client)
    }

    @Test fun `at home the local network still wins over Tailscale`() = runTest {
        val computer = computer().apply { reachable += setOf(HOME, TAILNET) }
        val client = started(computer)
        assertEquals(HOME, client.route?.host)
        end(client)
    }
}
