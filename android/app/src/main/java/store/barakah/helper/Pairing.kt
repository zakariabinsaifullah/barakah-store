package store.barakah.helper

/**
 * Where the shop computer is and the code that proves this phone was paired with it.
 * It comes from the QR code in the PC app (Settings → Phone bridge):
 * `http://<ip>:<port>/b/<pairing code>/`.
 */
data class Pairing(val host: String, val port: Int, val token: String) {

    /** Every address of the bridge starts with this. */
    val base: String get() = "http://$host:$port/b/$token"

    /** What is shown to the owner and saved. */
    val url: String get() = "$base/"

    companion object {
        private val SHAPE =
            Regex("""^http://(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{2,5})/b/([A-Za-z0-9]{8,64})/?$""")

        /**
         * Reads a scanned or typed address. Returns null unless it is exactly a phone-bridge
         * address on a local network: the app sends SMS texts to it over plain HTTP, so it must
         * never be an address on the internet.
         */
        fun parse(text: String?): Pairing? {
            val m = SHAPE.matchEntire(text?.trim() ?: return null) ?: return null
            val parts = (1..4).map { m.groupValues[it].toIntOrNull() ?: return null }
            if (parts.any { it > 255 }) return null
            val port = m.groupValues[5].toIntOrNull() ?: return null
            if (port !in 1..65535) return null
            if (!isLocal(parts[0], parts[1])) return null
            return Pairing(parts.joinToString("."), port, m.groupValues[6])
        }

        /** 10.x.x.x, 172.16–31.x.x and 192.168.x.x: the addresses routers give out at home. */
        private fun isLocal(a: Int, b: Int): Boolean =
            a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168)
    }
}
