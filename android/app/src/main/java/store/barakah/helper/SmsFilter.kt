package store.barakah.helper

/** What happens to one SMS that arrived on the phone. */
enum class Decision {
    /** Sent to the shop computer's inbox. */
    FORWARD,

    /** The sender is not on the list: the message stays on the phone. */
    NOT_LISTED,

    /** The owner switched this sender off. */
    SWITCHED_OFF,

    /** Looks like a one-time code or a "never share" warning: never leaves the phone. */
    OTP,

    /** From a mobile operator but not about a recharge (offers, data packs…). */
    NOT_RECHARGE,
}

/**
 * Decides which messages may leave the phone (PLAN §20.2). Pure logic, no Android.
 *
 * Only mobile-banking providers and the mobile operators are listened to, and even from those
 * a message that looks like a one-time code is never sent. When in doubt it does NOT forward:
 * a message the owner wanted can still be pasted by hand, but one that left the phone cannot
 * be taken back.
 */
object SmsFilter {
    /** Groups of senders the owner can switch on and off; the key is saved in settings. */
    val GROUPS: List<String> =
        listOf("bkash", "nagad", "rocket", "upay", "othermfs", "gp", "robi", "banglalink", "teletalk")

    private val OPERATORS = setOf("gp", "robi", "banglalink", "teletalk")

    /** "bKash" → "bkash", "GP-INFO" → "gpinfo", "+8801…" → "8801…". */
    fun normalise(sender: String): String = sender.lowercase().filter { it.isLetterOrDigit() }

    /** The group a sender belongs to, or null when it is nobody we listen to. */
    fun groupOf(sender: String): String? {
        val s = normalise(sender)
        return when {
            s.isEmpty() -> null
            "bkash" in s -> "bkash"
            "nagad" in s -> "nagad"
            "rocket" in s || "dbbl" in s || s == "16216" -> "rocket"
            "upay" in s -> "upay"
            "surecash" in s || "mcash" in s || "mycash" in s || "okwallet" in s ||
                "telecash" in s || "cellfin" in s || s == "tap" -> "othermfs"
            "grameen" in s || s == "gp" || s.startsWith("gp") -> "gp"
            "robi" in s || "airtel" in s -> "robi"
            "banglalink" in s || s == "bl" -> "banglalink"
            "teletalk" in s -> "teletalk"
            else -> null
        }
    }

    private val OTP = Regex(
        listOf(
            """\botp\b""",
            """one[\s-]?time""",
            """verif""",
            """security\s+code""",
            """pass\s?code""",
            """password""",
            """\bpin\b""",
            """(do\s+not|don'?t|never)\s+share""",
            """\bcode\b""",
            "ওটিপি",
            "ভেরিফিকেশন",
            "কোড",
            "পাসওয়ার্ড",
            "পিন",
            "শেয়ার করবেন না",
            "কাউকে দিবেন না",
        ).joinToString("|"),
        RegexOption.IGNORE_CASE,
    )

    private val RECHARGE = Regex(
        """recharge|top[\s-]?up|flexi\s?load|easy\s?load|\bload\b|রিচার্জ|লোড""",
        RegexOption.IGNORE_CASE,
    )

    fun looksLikeOtp(body: String): Boolean = OTP.containsMatchIn(body)

    /**
     * @param switchedOff groups the owner turned off
     * @param extraSenders senders the owner added by hand (compared after [normalise])
     */
    fun decide(
        sender: String,
        body: String,
        switchedOff: Set<String> = emptySet(),
        extraSenders: Set<String> = emptySet(),
    ): Decision {
        val group = groupOf(sender)
        val extra = normalise(sender) in extraSenders.map(::normalise)
        if (group == null && !extra) return Decision.NOT_LISTED
        if (!extra && group in switchedOff) return Decision.SWITCHED_OFF
        if (looksLikeOtp(body)) return Decision.OTP
        // Operators send offers all day; only a recharge confirmation is of use to the shop.
        if (!extra && group in OPERATORS && !RECHARGE.containsMatchIn(body)) {
            return Decision.NOT_RECHARGE
        }
        return Decision.FORWARD
    }
}
