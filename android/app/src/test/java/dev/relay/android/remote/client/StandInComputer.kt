package dev.relay.android.remote.client

import dev.relay.android.remote.Bridge
import dev.relay.android.remote.crypto.Base64Url
import dev.relay.android.remote.crypto.Channel
import dev.relay.android.remote.crypto.KeyPair
import dev.relay.android.remote.crypto.ServerHandshake
import dev.relay.android.remote.model.RemoteCredentials
import dev.relay.android.remote.wire.Opened
import dev.relay.android.remote.wire.WireData
import dev.relay.android.remote.wire.openWire
import dev.relay.android.remote.wire.sealFrame

/** A computer on the far end of a network tests can cut: hosts not in [reachable] swallow what's sent, as a dead route does. */
internal class StandInComputer(private val now: () -> Long, private val bridge: Int = Bridge.VERSION) : SocketFactory {
    data class Dialled(val at: Long, val host: String)

    private val key = KeyPair.generate()
    val reachable = mutableSetOf<String>()
    val dials = mutableListOf<Dialled>()
    /** Takes connections but never says hello back. */
    var slowToSignIn = false
    private val open = mutableListOf<Line>()

    fun credentials(vararg hosts: String) = RemoteCredentials(
        hosts = hosts.toList(), port = 7000, key = Base64Url.encode(key.public), name = "Mac", deviceId = "d", token = "t",
    )

    /** The network under every open connection is gone; nobody is told. */
    fun cutOpenLines() = open.forEach { it.cut = true }

    override fun open(url: String, listener: SocketListener): RemoteSocket {
        val host = url.removePrefix("ws://").substringBefore(":")
        dials += Dialled(now(), host)
        val line = Line(listener, cut = host !in reachable)
        open += line
        if (!line.cut) listener.onOpen()
        return line
    }

    private inner class Line(private val listener: SocketListener, var cut: Boolean) : RemoteSocket {
        private var channel: Channel? = null

        override fun send(data: WireData) {
            if (cut || slowToSignIn) return
            val signedIn = channel
            if (signedIn == null) {
                val handshake = ServerHandshake(key, (data as WireData.Text).text)
                channel = handshake.channel
                return listener.onMessage(WireData.Text(handshake.hello))
            }
            val text = (openWire(signedIn, data) as Opened.Json).text
            when {
                "\"auth\"" in text -> answer(signedIn, """{"t":"ready","name":"Mac","bridge":$bridge}""")
                "\"on\":false" in text -> answer(signedIn, """{"t":"tick"}""")
            }
        }

        private fun answer(channel: Channel, frame: String) =
            listener.onMessage(sealFrame(channel, frame, compact = false))

        override fun cancel() {
            cut = true
        }
    }
}
