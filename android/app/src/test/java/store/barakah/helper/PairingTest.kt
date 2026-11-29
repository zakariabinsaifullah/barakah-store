package store.barakah.helper

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingTest {
    @Test
    fun readsTheAddressFromTheQrCode() {
        val p = Pairing.parse(" http://192.168.0.10:17872/b/abcd2345efgh/ ")
        assertEquals(Pairing("192.168.0.10", 17872, "abcd2345efgh"), p)
        assertEquals("http://192.168.0.10:17872/b/abcd2345efgh", p!!.base)
        // Without the last slash, and the other home-network ranges.
        assertEquals("10.0.0.5", Pairing.parse("http://10.0.0.5:17872/b/abcd2345efgh")?.host)
        assertEquals("172.20.1.2", Pairing.parse("http://172.20.1.2:8080/b/abcd2345efgh/")?.host)
    }

    @Test
    fun refusesAnythingThatIsNotALocalBridgeAddress() {
        val bad = listOf(
            null,
            "",
            "hello",
            "https://192.168.0.10:17872/b/abcd2345efgh/", // not plain http as the bridge serves
            "http://8.8.8.8:17872/b/abcd2345efgh/", // an address on the internet
            "http://172.32.0.1:17872/b/abcd2345efgh/", // just outside the private range
            "http://example.com:17872/b/abcd2345efgh/", // a name, not a local address
            "http://192.168.0.300:17872/b/abcd2345efgh/",
            "http://192.168.0.10:17872/b/short/", // code too short
            "http://192.168.0.10:17872/x/abcd2345efgh/",
            "http://192.168.0.10:17872/b/abcd2345efgh/extra",
            "http://192.168.0.10:99999/b/abcd2345efgh/",
        )
        for (text in bad) assertNull(text, Pairing.parse(text))
    }
}
