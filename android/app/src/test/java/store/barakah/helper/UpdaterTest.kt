package store.barakah.helper

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdaterTest {
    private fun release(tag: String, vararg assets: String, draft: Boolean = false, pre: Boolean = false) =
        """{"tag_name":"$tag","draft":$draft,"prerelease":$pre,"assets":[""" +
            assets.joinToString(",") {
                """{"name":"$it","browser_download_url":"https://github.com/o/r/releases/download/$tag/$it"}"""
            } + "]}"

    @Test
    fun comparesVersionsByNumberNotByText() {
        assertTrue(Updater.compareVersions("0.10.0", "0.9.9") > 0)
        assertTrue(Updater.compareVersions("0.2.0", "0.2.1") < 0)
        assertEquals(0, Updater.compareVersions("1.0", "1.0.0"))
    }

    @Test
    fun findsTheNewestHelperApkAmongTheReleases() {
        val json = "[" + listOf(
            // A desktop-only release: no helper APK in it.
            release("v0.7.0", "Barakah.Store_0.7.0_x64-setup.exe"),
            release("v0.6.0", "barakah-helper-0.3.0-release.apk", "latest.json"),
            release("v0.5.0", "barakah-helper-0.2.0-release.apk"),
            // Not for everyone yet.
            release("v0.8.0", "barakah-helper-0.9.0-release.apk", draft = true),
            release("v0.8.1", "barakah-helper-0.9.1-release.apk", pre = true),
            // A debug build or another file is never offered.
            release("v0.6.1", "barakah-helper-0.4.0-debug.apk", "notes.apk"),
        ).joinToString(",") + "]"

        val found = Updater.newest(json, "0.2.0")
        assertEquals("0.3.0", found?.version)
        assertEquals(
            "https://github.com/o/r/releases/download/v0.6.0/barakah-helper-0.3.0-release.apk",
            found?.url,
        )
        // Already on the newest, or ahead of it: nothing to offer.
        assertNull(Updater.newest(json, "0.3.0"))
        assertNull(Updater.newest(json, "1.0.0"))
        assertNull(Updater.newest("not json", "0.1.0"))
        assertNull(Updater.newest("[]", "0.1.0"))
    }

    @Test
    fun refusesADownloadAddressThatIsNotOnGitHub() {
        val json = """[{"draft":false,"prerelease":false,"assets":[
            {"name":"barakah-helper-9.0.0-release.apk","browser_download_url":"https://example.com/x.apk"}
        ]}]"""
        assertNull(Updater.newest(json, "0.1.0"))
    }
}
