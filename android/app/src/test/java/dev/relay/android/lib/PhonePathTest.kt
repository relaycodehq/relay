package dev.relay.android.lib

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkAddress
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkCapabilities.TRANSPORT_CELLULAR
import android.net.NetworkCapabilities.TRANSPORT_VPN
import android.net.NetworkCapabilities.TRANSPORT_WIFI
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowNetwork
import org.robolectric.shadows.ShadowNetworkCapabilities

/** What counts as the phone moving to another network. */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [36])
@OptIn(ExperimentalCoroutinesApi::class)
class PhonePathTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private val wifi = ShadowNetwork.newInstance(101)
    private val vpn = ShadowNetwork.newInstance(102)

    private fun TestScope.paths(): List<PhonePath?> {
        val seen = mutableListOf<PhonePath?>()
        shadowOf(connectivity).setDefaultNetworkActive(true)
        backgroundScope.launch { phonePath(context).collect(seen::add) }
        runCurrent()
        tell { it.onAvailable(wifi) }
        report(wifi, setOf(TRANSPORT_WIFI), "192.168.1.9")
        settle()
        seen.subList(0, seen.size - 1).clear()
        return seen
    }

    private fun tell(what: (ConnectivityManager.NetworkCallback) -> Unit) =
        shadowOf(connectivity).networkCallbacks.forEach(what)

    private fun TestScope.settle() {
        advanceTimeBy(400)
        runCurrent()
    }

    private fun report(network: Network, transports: Set<Int>, vararg addresses: String) {
        val caps = ShadowNetworkCapabilities.newInstance()
        transports.forEach { shadowOf(caps).addTransportType(it) }
        val link = LinkProperties().apply { setLinkAddresses(addresses.map(::address)) }
        tell { it.onCapabilitiesChanged(network, caps) }
        tell { it.onLinkPropertiesChanged(network, link) }
    }

    /** LinkAddress's constructors are hidden; only tests make one. */
    private fun address(text: String) =
        LinkAddress::class.java.getConstructor(String::class.java).newInstance("$text/${if (':' in text) 64 else 24}")

    @Test fun aVpnComingUpIsOneMove() = runTest {
        val paths = paths()
        tell { it.onAvailable(vpn) }
        report(vpn, setOf(TRANSPORT_VPN, TRANSPORT_WIFI))
        report(vpn, setOf(TRANSPORT_VPN, TRANSPORT_WIFI), "100.80.1.9")
        settle()
        assertEquals(2, paths.size)
        assertEquals(setOf("100.80.1.9"), paths.last()?.addresses)
    }

    @Test fun leavingWifiUnderAVpnIsAMove() = runTest {
        val paths = paths()
        report(vpn, setOf(TRANSPORT_VPN, TRANSPORT_WIFI), "100.80.1.9")
        settle()
        report(vpn, setOf(TRANSPORT_VPN, TRANSPORT_CELLULAR), "100.80.1.9")
        settle()
        assertEquals(3, paths.size)
    }

    @Test fun aRenewedIpv6AddressOrNewSignalIsNot() = runTest {
        val paths = paths()
        report(wifi, setOf(TRANSPORT_WIFI), "192.168.1.9", "2001:db8::5")
        settle()
        assertEquals(1, paths.size)
    }

    @Test fun noNetworkIsNull() = runTest {
        val paths = paths()
        tell { it.onLost(wifi) }
        settle()
        assertNull(paths.last())
    }
}
