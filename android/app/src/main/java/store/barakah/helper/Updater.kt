package store.barakah.helper

import org.json.JSONArray
import org.json.JSONException
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** A newer version of this app that can be downloaded. */
data class AppUpdate(val version: String, val url: String)

/**
 * Finds and downloads a newer version of this app from the project's GitHub Releases, the
 * same place the desktop app gets its updates from.
 *
 * This is the ONE thing in the app that uses the internet. It only asks "which versions
 * exist?" and downloads the file; nothing about the shop, its messages or its numbers is
 * sent. Android itself refuses to install the file unless it is signed with the same key as
 * the app that is already installed.
 */
object Updater {
    private const val RELEASES =
        "https://api.github.com/repos/zakariabinsaifullah/barakah-store/releases?per_page=15"
    private val APK = Regex("""^barakah-helper-(\d+\.\d+\.\d+)-release\.apk$""")

    /** Negative, zero or positive as `a` is older than, the same as, or newer than `b`. */
    fun compareVersions(a: String, b: String): Int {
        val x = a.split('.').map { it.toIntOrNull() ?: 0 }
        val y = b.split('.').map { it.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(x.size, y.size)) {
            val d = (x.getOrElse(i) { 0 }).compareTo(y.getOrElse(i) { 0 })
            if (d != 0) return d
        }
        return 0
    }

    /**
     * Reads GitHub's list of releases and returns the newest helper APK that is newer than
     * `current`, or null. Drafts and pre-releases are skipped.
     */
    fun newest(releasesJson: String, current: String): AppUpdate? {
        val releases = try {
            JSONArray(releasesJson)
        } catch (e: JSONException) {
            return null
        }
        var best: AppUpdate? = null
        for (i in 0 until releases.length()) {
            val release = releases.optJSONObject(i) ?: continue
            if (release.optBoolean("draft") || release.optBoolean("prerelease")) continue
            val assets = release.optJSONArray("assets") ?: continue
            for (j in 0 until assets.length()) {
                val asset = assets.optJSONObject(j) ?: continue
                val version = APK.matchEntire(asset.optString("name"))?.groupValues?.get(1) ?: continue
                val url = asset.optString("browser_download_url")
                if (!url.startsWith("https://github.com/")) continue
                if (compareVersions(version, best?.version ?: current) > 0) {
                    best = AppUpdate(version, url)
                }
            }
        }
        return best
    }

    /** What [check] can come back with. */
    sealed interface Result {
        data class Found(val update: AppUpdate) : Result
        data object UpToDate : Result
        /** No internet, or GitHub did not answer. */
        data object Failed : Result
    }

    /** Asks GitHub. Blocks: never call on the main thread. */
    fun check(current: String): Result {
        val conn = try {
            URL(RELEASES).openConnection() as HttpURLConnection
        } catch (e: IOException) {
            return Result.Failed
        }
        return try {
            conn.connectTimeout = 10_000
            conn.readTimeout = 15_000
            conn.setRequestProperty("Accept", "application/vnd.github+json")
            conn.setRequestProperty("User-Agent", "barakah-helper")
            if (conn.responseCode != 200) return Result.Failed
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            newest(body, current)?.let { Result.Found(it) } ?: Result.UpToDate
        } catch (e: IOException) {
            Result.Failed
        } finally {
            conn.disconnect()
        }
    }

    /**
     * Downloads the APK into `folder`. `onProgress` gets 0–100 (or -1 when the size is not
     * known). Returns the file, or null when it could not be fetched. Blocks.
     */
    fun download(update: AppUpdate, folder: File, onProgress: (Int) -> Unit): File? {
        folder.mkdirs()
        // Old downloads are of no use once a newer one is wanted.
        folder.listFiles()?.forEach { it.delete() }
        val target = File(folder, "barakah-helper-${update.version}.apk")
        val conn = try {
            URL(update.url).openConnection() as HttpURLConnection
        } catch (e: IOException) {
            return null
        }
        return try {
            conn.connectTimeout = 15_000
            conn.readTimeout = 30_000
            conn.instanceFollowRedirects = true
            conn.setRequestProperty("User-Agent", "barakah-helper")
            if (conn.responseCode != 200) return null
            val total = conn.contentLengthLong
            var done = 0L
            var shown = -2
            conn.inputStream.use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        output.write(buffer, 0, n)
                        done += n
                        val percent = if (total > 0) (done * 100 / total).toInt() else -1
                        if (percent != shown) {
                            shown = percent
                            onProgress(percent)
                        }
                    }
                }
            }
            // A cut-off download must not be offered to the installer.
            if (done < MIN_APK_BYTES || (total > 0 && done != total)) {
                target.delete()
                null
            } else {
                target
            }
        } catch (e: IOException) {
            target.delete()
            null
        } finally {
            conn.disconnect()
        }
    }

    private const val MIN_APK_BYTES = 500_000L
}
