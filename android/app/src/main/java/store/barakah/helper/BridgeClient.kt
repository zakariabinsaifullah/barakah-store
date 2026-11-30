package store.barakah.helper

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** What asking the computer "are you there?" can come back with. */
sealed interface Hello {
    /** It is Barakah Store and the code is right. */
    data class Connected(val version: String) : Hello

    /** Nothing answered: PC off, other Wi-Fi, bridge off, or the address changed. */
    data object Unreachable : Hello

    /** Something answered but refused the pairing code. */
    data object WrongCode : Hello

    /** Something answered, but it is not Barakah Store. */
    data object NotOurs : Hello
}

/**
 * Talks to the phone bridge of the PC app (PLAN §19, §20). Every call blocks: run it off the
 * main thread. Only ever contacts the paired local address.
 */
object BridgeClient {
    private const val TIMEOUT_MS = 3000

    private fun open(pairing: Pairing, path: String): HttpURLConnection =
        (URL(pairing.base + path).openConnection() as HttpURLConnection).apply {
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            useCaches = false
        }

    fun hello(pairing: Pairing): Hello {
        val conn = try {
            open(pairing, "/api/hello")
        } catch (e: IOException) {
            return Hello.Unreachable
        }
        return try {
            when (conn.responseCode) {
                200 -> {
                    val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                    if (json.optString("app") == "barakah-store") {
                        Hello.Connected(json.optString("version"))
                    } else {
                        Hello.NotOurs
                    }
                }
                403 -> Hello.WrongCode
                // An older PC app has no /api/hello yet (404) but is still ours if it knew the code.
                404 -> Hello.Connected("")
                else -> Hello.NotOurs
            }
        } catch (e: IOException) {
            Hello.Unreachable
        } catch (e: org.json.JSONException) {
            Hello.NotOurs
        } finally {
            conn.disconnect()
        }
    }

    /** What is waiting to be dialled, or null when the computer did not answer. */
    fun pending(pairing: Pairing): List<DialItem>? {
        val conn = try {
            open(pairing, "/api/pending")
        } catch (e: IOException) {
            return null
        }
        return try {
            if (conn.responseCode != 200) return null
            DialItems.parse(conn.inputStream.bufferedReader().use { it.readText() })
        } catch (e: IOException) {
            null
        } finally {
            conn.disconnect()
        }
    }

    /** Tells the computer the code has been put in the dialler, so it stops offering it. */
    fun done(pairing: Pairing, id: String): Boolean =
        post(pairing, "/api/done", JSONObject().put("id", id))

    /** Hands one SMS to the PC's inbox. True when the PC took it. */
    fun sendSms(pairing: Pairing, sender: String, body: String, receivedAtMs: Long): Boolean =
        post(
            pairing,
            "/api/sms",
            JSONObject().put("sender", sender).put("body", body).put("at", receivedAtMs),
        )

    /**
     * Sends a scanned barcode or spoken words to the sale screen open on the PC (PLAN §21).
     * `texts`: what was scanned, or the ways the speech may have been heard, best first.
     */
    fun sendPos(pairing: Pairing, kind: String, texts: List<String>): Boolean =
        post(
            pairing,
            "/api/pos",
            JSONObject()
                .put("kind", kind)
                .put("text", texts.firstOrNull().orEmpty())
                .put("alts", org.json.JSONArray(texts.drop(1))),
        )

    private fun post(pairing: Pairing, path: String, json: JSONObject): Boolean {
        val payload = json.toString().toByteArray(Charsets.UTF_8)
        val conn = try {
            open(pairing, path)
        } catch (e: IOException) {
            return false
        }
        return try {
            conn.requestMethod = "POST"
            conn.doOutput = true
            conn.setFixedLengthStreamingMode(payload.size)
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            conn.outputStream.use { it.write(payload) }
            conn.responseCode == 200
        } catch (e: IOException) {
            false
        } finally {
            conn.disconnect()
        }
    }
}
