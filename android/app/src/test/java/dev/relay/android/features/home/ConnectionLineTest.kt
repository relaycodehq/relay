package dev.relay.android.features.home

import android.content.pm.PackageInfo
import android.net.ConnectivityManager
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.relay.android.lib.navigation.LocalNavigator
import dev.relay.android.lib.navigation.Navigator
import dev.relay.android.lib.navigation.Route
import dev.relay.android.remote.OfflineCache
import dev.relay.android.remote.Remote
import dev.relay.android.remote.client.RemoteClient
import dev.relay.android.remote.client.StandInComputer
import dev.relay.android.remote.credentials.ComputerSeen
import dev.relay.android.remote.credentials.CredentialStore
import dev.relay.android.remote.credentials.Paired
import dev.relay.android.remote.credentials.SecretBox
import dev.relay.android.ui.theme.RelayPaperDark
import dev.relay.android.ui.theme.RelayTheme
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowNetwork

@RunWith(AndroidJUnit4::class)
@Config(sdk = [36])
class ConnectionLineTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    @get:Rule val folder = TemporaryFolder()

    private object PlainBox : SecretBox {
        override fun seal(plain: ByteArray) = plain
        override fun open(sealed: ByteArray) = sealed
    }

    private object Nowhere : Navigator {
        override val stack = listOf<Route>(Route.Home)
        override val canGoBack = false
        override fun push(route: Route) {}
        override fun pop() = false
        override fun replace(route: Route) {}
        override fun openInPane(route: Route) {}
        override fun home() {}
    }

    private val computer = StandInComputer(System::currentTimeMillis)

    private fun remote(): Remote = runBlocking {
        val saved = computer.credentials("192.168.1.2", "100.80.1.2")
        val store = CredentialStore(folder.newFolder("computers"), PlainBox)
        store.saveCredentials(saved)
        store.savePaired(Paired(listOf(saved.key), saved.key))
        Remote(
            store = store,
            cache = OfflineCache(folder.newFolder("cache")),
            seen = ComputerSeen(folder.root.resolve("seen.json")),
            appVersion = "1.0.0",
            deviceName = "Test phone",
            newClient = { start, listener -> RemoteClient(start, listener, computer) },
        ).also { it.load() }
    }

    @Test
    fun tailscaleOffIsOfferedWhileStillConnectingAndGoesOnceItsOn() {
        shadowOf(compose.activity.packageManager).installPackage(PackageInfo().apply { packageName = "com.tailscale.ipn" })
        val remote = remote()
        compose.mainClock.autoAdvance = false
        compose.setContent {
            CompositionLocalProvider(LocalNavigator provides Nowhere) {
                RelayTheme(RelayPaperDark) { ConnectionLine(remote) }
            }
        }
        compose.mainClock.advanceTimeBy(1_000)
        compose.onNodeWithText("Connecting to Mac…").assertExists()
        assertEquals(0, compose.onAllNodesWithText("Turn on").fetchSemanticsNodes().size)

        compose.mainClock.advanceTimeBy(3_000)
        compose.onNodeWithText("Still connecting to Mac. Tailscale is off on this phone.").assertExists()
        compose.onNodeWithText("Turn on").assertExists()

        val connectivity = compose.activity.getSystemService(ConnectivityManager::class.java)
        compose.runOnUiThread {
            shadowOf(connectivity).networkCallbacks.toList().forEach { it.onAvailable(ShadowNetwork.newInstance(7)) }
        }
        // Delivers the callback's state change to Compose; the stopped clock doesn't.
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(100)
        compose.onNodeWithText("Connecting to Mac…").assertExists()
        assertEquals(0, compose.onAllNodesWithText("Turn on").fetchSemanticsNodes().size)
        remote.stop()
    }
}
