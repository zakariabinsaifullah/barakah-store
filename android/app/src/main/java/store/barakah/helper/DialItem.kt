package store.barakah.helper

import org.json.JSONException
import org.json.JSONObject

/** Something the shop computer wants dialled: a recharge code, ready up to the PIN. */
data class DialItem(val id: String, val title: String, val sub: String, val dial: String)

object DialItems {
    /** Reads the answer of `GET …/api/pending`: `{ "items": [ { id, title, sub, dial } ] }`. */
    fun parse(json: String): List<DialItem> {
        val items = try {
            JSONObject(json).optJSONArray("items") ?: return emptyList()
        } catch (e: JSONException) {
            return emptyList()
        }
        val out = mutableListOf<DialItem>()
        for (i in 0 until items.length()) {
            val o = items.optJSONObject(i) ?: continue
            val id = o.optString("id")
            val dial = o.optString("dial")
            if (id.isEmpty() || dial.isEmpty()) continue
            out += DialItem(id, o.optString("title"), o.optString("sub"), dial)
        }
        return out
    }

    /**
     * The address that opens the phone's dialler with the code typed in. Only what a dialler
     * understands is kept (digits, `*`, `#`, `+`); `#` has to be written as `%23` in an address.
     * The dialler is only OPENED: the person adds the PIN and presses call (PLAN §19).
     */
    fun telUri(code: String): String =
        "tel:" + code.filter { it.isDigit() || it == '*' || it == '#' || it == '+' }
            .replace("#", "%23")
}
