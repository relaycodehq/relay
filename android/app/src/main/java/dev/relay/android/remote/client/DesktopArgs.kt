package dev.relay.android.remote.client

import dev.relay.android.remote.Bridge
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/**
 * A desktop call's arguments as they go, as shared/remote-client sends them. Left-out
 * (null) ones at the end go: JSON would turn them into nulls, which an optional
 * parameter refuses. An explicit [JsonNull] stays, for a parameter that takes null,
 * such as `selectAgentWorktree`'s "the project folder". A send's `to` goes for
 * desktops that don't know it.
 */
internal fun desktopArgs(method: String, args: List<JsonElement?>, bridge: Int?): JsonArray {
    val sent = args.dropLastWhile { it == null }.toMutableList()
    if (method == "sendProjectChat" && (bridge ?: 0) < Bridge.RECIPIENT) {
        val send = sent.getOrNull(1) as? JsonObject
        if (send != null) sent[1] = JsonObject(send - "to")
    }
    return JsonArray(sent.map { it ?: JsonNull })
}
