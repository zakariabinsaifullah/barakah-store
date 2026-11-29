package store.barakah.helper

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DialQrTest {
    @Test
    fun readsThePcAppsQrCode() {
        assertEquals(
            DialItem("scanned", "01712345678", "Tk 50 · Recharge · GP", "*123*01712345678*50*"),
            DialQr.parse("BKS1|01712345678|*123*01712345678*50*|Tk 50 · Recharge · GP"),
        )
        // No code: the number alone, to copy or to put in the dialler.
        assertEquals(DialItem("scanned", "01712345678", "", ""), DialQr.parse("BKS1|01712345678||"))
        // A code with anything that is not a dialler character is not used at all.
        assertEquals("", DialQr.parse("BKS1|01712345678|*247#;x=1|label")?.dial)
        assertEquals("*247#", DialQr.parse("BKS1|01712345678|*247#|label")?.dial)
        // A label may itself contain the separator.
        assertEquals("a|b", DialQr.parse("BKS1|01712345678||a|b")?.sub)
    }

    @Test
    fun readsThePlainNumberCodesToo() {
        assertEquals("01712345678", DialQr.parse("tel:01712345678")?.title)
        assertEquals("8801712345678", DialQr.parse("+880 1712-345678")?.title)
        assertEquals("01712345678", DialQr.parse("০১৭১২৩৪৫৬৭৮")?.title)
    }

    @Test
    fun refusesEverythingElse() {
        for (text in listOf(null, "", "hello", "https://example.com", "BKS1|123||", "BKS1|", "12345")) {
            assertNull(text, DialQr.parse(text))
        }
        // A pairing address is not a number to dial.
        assertNull(DialQr.parse("http://192.168.0.10:17872/b/abcd2345efgh/"))
    }
}
