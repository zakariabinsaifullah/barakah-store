package store.barakah.helper

import org.junit.Assert.assertEquals
import org.junit.Test

class DialItemsTest {
    @Test
    fun readsWhatTheComputerOffersToDial() {
        val json = """{"items":[
            {"id":"a1","title":"01712345678","sub":"GP · Tk 50","dial":"*123*01712345678*50*"},
            {"id":"","title":"no id","dial":"*1#"},
            {"id":"a2","title":"no code"},
            "nonsense"
        ]}"""
        assertEquals(
            listOf(DialItem("a1", "01712345678", "GP · Tk 50", "*123*01712345678*50*")),
            DialItems.parse(json),
        )
        assertEquals(emptyList<DialItem>(), DialItems.parse("{}"))
        assertEquals(emptyList<DialItem>(), DialItems.parse("not json"))
    }

    @Test
    fun buildsADiallerAddressFromDiallerCharactersOnly() {
        assertEquals("tel:*123*01712345678*50*", DialItems.telUri("*123*01712345678*50*"))
        assertEquals("tel:*121%23", DialItems.telUri("*121#"))
        // Anything a dialler does not understand is dropped, never passed on.
        assertEquals("tel:*12*3", DialItems.telUri("*12 *3;wait=x&y"))
    }
}
