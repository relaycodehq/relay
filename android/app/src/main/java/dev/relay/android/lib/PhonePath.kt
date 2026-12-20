package dev.relay.android.lib

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import java.net.Inet4Address

/**
 * The way packets leave the phone. With a VPN up the network is the VPN's, and stays it while the
 * phone moves from Wi-Fi to cellular underneath; only [transports] changes then. A VPN that starts
 * before it has its address changes [addresses].
 *
 * IPv6 addresses are left out: phones renew them by themselves on a network that stays.
 */
data class PhonePath(val network: Network, val transports: Set<Int>, val addresses: Set<String>)

/** A new value on every move, null without a network. The first comes at once; after that, once a move has settled. */
@OptIn(FlowPreview::class)
fun phonePath(context: Context): Flow<PhonePath?> {
    var first = true
    return pathChanges(context)
        .debounce { if (first) 0L.also { first = false } else SETTLED_MS }
        .distinctUntilChanged()
}

private fun pathChanges(context: Context): Flow<PhonePath?> = callbackFlow {
    val connectivity = context.getSystemService(ConnectivityManager::class.java)
    if (connectivity == null) {
        trySend(null)
        awaitClose()
        return@callbackFlow
    }
    fun send(network: Network?) {
        val caps = network?.let(connectivity::getNetworkCapabilities)
        trySend(if (network == null || caps == null) null else pathOf(network, caps, connectivity.getLinkProperties(network)))
    }
    send(connectivity.activeNetwork)
    val callback = object : ConnectivityManager.NetworkCallback() {
        private var caps: NetworkCapabilities? = null
        private var link: LinkProperties? = null

        override fun onAvailable(network: Network) {
            caps = null
            link = null
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            caps = networkCapabilities
            changed(network)
        }

        override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
            link = linkProperties
            changed(network)
        }

        override fun onLost(network: Network) {
            trySend(null)
        }

        private fun changed(network: Network) {
            trySend(pathOf(network, caps ?: return, link ?: return))
        }
    }
    // Past the system's limit on callbacks this throws; then the first value stands.
    val registered = runCatching { connectivity.registerDefaultNetworkCallback(callback) }.isSuccess
    awaitClose { if (registered) connectivity.unregisterNetworkCallback(callback) }
}

private fun pathOf(network: Network, caps: NetworkCapabilities, link: LinkProperties?) = PhonePath(
    network = network,
    transports = TRANSPORTS.filterTo(HashSet(), caps::hasTransport),
    addresses = link?.linkAddresses.orEmpty().map { it.address }.filterIsInstance<Inet4Address>()
        .mapNotNullTo(HashSet()) { it.hostAddress },
)

private val TRANSPORTS = listOf(
    NetworkCapabilities.TRANSPORT_WIFI,
    NetworkCapabilities.TRANSPORT_CELLULAR,
    NetworkCapabilities.TRANSPORT_ETHERNET,
    NetworkCapabilities.TRANSPORT_BLUETOOTH,
    NetworkCapabilities.TRANSPORT_VPN,
)

/** A move comes as several callbacks, through no network at times. */
private const val SETTLED_MS = 300L
