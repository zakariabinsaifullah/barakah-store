package store.barakah.helper

/**
 * Reads a QR code scanned from the shop computer's screen (PC app: the QR beside the number on
 * the recharge and mobile-banking forms). No Wi-Fi is needed: the phone only looks at the screen.
 *
 * Understood:
 *  - `BKS1|<number>|<dial code>|<label>`: the PC app's own format;
 *  - `tel:<number>` and a bare mobile number: the small QR buttons beside phone numbers.
 */
object DialQr {
    fun parse(text: String?): DialItem? {
        val raw = text?.trim().orEmpty()
        if (raw.isEmpty()) return null
        if (raw.startsWith("BKS1|")) {
            val parts = raw.split('|', limit = 4)
            val number = digits(parts.getOrNull(1).orEmpty())
            if (number.length < 10) return null
            // A code with anything a dialler does not understand is not trusted at all: the
            // number is still shown, to copy.
            val code = parts.getOrNull(2).orEmpty().trim()
                .takeIf { c -> c.all { it in '0'..'9' || it == '*' || it == '#' || it == '+' } }
                .orEmpty()
            return DialItem(ID, number, parts.getOrNull(3).orEmpty().trim(), code)
        }
        val number = digits(raw.removePrefix("tel:"))
        val looksLikeNumber = raw.removePrefix("tel:").all { it.isDigit() || it in "+- ()" }
        return if (looksLikeNumber && number.length in 10..15) DialItem(ID, number, "", "") else null
    }

    /** English digits only; Bangla digits are turned into English ones. */
    private fun digits(text: String): String =
        text.mapNotNull {
            when (it) {
                in '0'..'9' -> it
                in '০'..'৯' -> '0' + (it - '০')
                else -> null
            }
        }.joinToString("")

    /** A scanned item is not one of the computer's waiting items. */
    const val ID = "scanned"
}
