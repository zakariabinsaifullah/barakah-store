package store.barakah.helper

import android.content.Context

/** The little this app remembers: which computer it is paired with and when it last answered. */
class Prefs(context: Context) {
    private val store = context.getSharedPreferences("helper", Context.MODE_PRIVATE)

    var pairing: Pairing?
        get() = Pairing.parse(store.getString(KEY_URL, null))
        set(value) = store.edit().putString(KEY_URL, value?.url).apply()

    /** Milliseconds since 1970 of the last time the computer answered; 0 = never. */
    var lastOkAt: Long
        get() = store.getLong(KEY_LAST_OK, 0)
        set(value) = store.edit().putLong(KEY_LAST_OK, value).apply()

    /** Sender groups (see SmsFilter.GROUPS) the owner switched off. */
    var switchedOff: Set<String>
        get() = store.getStringSet(KEY_OFF, emptySet())?.toSet() ?: emptySet()
        set(value) = store.edit().putStringSet(KEY_OFF, value).apply()

    /** Senders the owner added by hand, as typed. */
    var extraSenders: Set<String>
        get() = store.getStringSet(KEY_EXTRA, emptySet())?.toSet() ?: emptySet()
        set(value) = store.edit().putStringSet(KEY_EXTRA, value).apply()

    /** When GitHub was last asked for a newer version (ms since 1970); 0 = never. */
    var updateCheckedAt: Long
        get() = store.getLong(KEY_UPDATE_AT, 0)
        set(value) = store.edit().putLong(KEY_UPDATE_AT, value).apply()

    /** The newer version found at the last check, so the notice shows without asking again. */
    var savedUpdate: AppUpdate?
        get() {
            val version = store.getString(KEY_UPDATE_VERSION, null) ?: return null
            val url = store.getString(KEY_UPDATE_URL, null) ?: return null
            return AppUpdate(version, url)
        }
        set(value) = store.edit()
            .putString(KEY_UPDATE_VERSION, value?.version)
            .putString(KEY_UPDATE_URL, value?.url)
            .apply()

    /** Language the sell screen listens for: "bn-BD" (default) or "en-IN". */
    var voiceLanguage: String
        get() = store.getString(KEY_VOICE_LANG, null)?.takeIf { it in VOICE_LANGUAGES } ?: VOICE_BANGLA
        set(value) = store.edit().putString(KEY_VOICE_LANG, value).apply()

    val sentCount: Long get() = store.getLong(KEY_SENT, 0)
    val lastSentAt: Long get() = store.getLong(KEY_LAST_SENT, 0)

    fun noteSent(now: Long) {
        store.edit().putLong(KEY_SENT, sentCount + 1).putLong(KEY_LAST_SENT, now).apply()
    }

    /**
     * The last few messages that arrived: sender and what was decided, never the text.
     * Lets the owner see why a message did or did not reach the computer.
     */
    val recent: List<Seen>
        get() = (store.getString(KEY_RECENT, "") ?: "").lines().mapNotNull { line ->
            val p = line.split('\t')
            if (p.size != 3) return@mapNotNull null
            val decision = runCatching { Decision.valueOf(p[2]) }.getOrNull()
            Seen(p[0].toLongOrNull() ?: return@mapNotNull null, p[1], decision ?: return@mapNotNull null)
        }

    @Synchronized
    fun noteSeen(sender: String, decision: Decision, now: Long) {
        val clean = sender.replace('\t', ' ').replace('\n', ' ')
        val lines = listOf("$now\t$clean\t${decision.name}") +
            (store.getString(KEY_RECENT, "") ?: "").lines().filter { it.isNotBlank() }
        store.edit().putString(KEY_RECENT, lines.take(RECENT_MAX).joinToString("\n")).apply()
    }

    private companion object {
        const val KEY_URL = "pairing_url"
        const val KEY_UPDATE_AT = "update_checked_at"
        const val KEY_UPDATE_VERSION = "update_version"
        const val KEY_UPDATE_URL = "update_url"
        const val KEY_LAST_OK = "last_ok_at"
        const val KEY_OFF = "senders_off"
        const val KEY_EXTRA = "senders_extra"
        const val KEY_SENT = "sent_count"
        const val KEY_LAST_SENT = "last_sent_at"
        const val KEY_RECENT = "recent_seen"
        const val KEY_VOICE_LANG = "voice_language"
        const val RECENT_MAX = 8
    }
}

/** One SMS that arrived: who sent it and what the app did with it. */
data class Seen(val at: Long, val sender: String, val decision: Decision)

/** Bangla as spoken in Bangladesh. */
const val VOICE_BANGLA = "bn-BD"

/** English with a South Asian accent, which hears brand names said here best. */
const val VOICE_ENGLISH = "en-IN"

private val VOICE_LANGUAGES = setOf(VOICE_BANGLA, VOICE_ENGLISH)
