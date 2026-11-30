package store.barakah.helper

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.text.format.DateFormat
import android.view.View
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.os.LocaleListCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import com.google.android.material.bottomnavigation.BottomNavigationView
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.io.File
import java.util.Date
import java.util.concurrent.Executors

/**
 * The app's one window: the brand header, four screens under a bottom navigation
 * (Home, Dial, Messages, Settings), and every action those screens can ask for.
 */
class MainActivity : AppCompatActivity() {
    lateinit var prefs: Prefs
        private set

    /** What the computer last answered; null = not asked yet, or not paired. */
    var hello: Hello? = null
        private set

    /** SMS waiting on the phone to be handed over (read off the main thread). */
    var waitingSms: Int = 0
        private set

    /** A newer version of this app, when one was found on GitHub. */
    var update: AppUpdate? = null
        private set

    /** Percent of the update downloaded so far (-1 = size unknown); null = not downloading. */
    var updateProgress: Int? = null
        private set

    private val worker = Executors.newSingleThreadExecutor()
    /** Its own thread: the internet may be slow and must not hold up the link to the PC. */
    private val updates = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private lateinit var pill: TextView
    private lateinit var nav: BottomNavigationView
    private var current: String = TAG_HOME

    /** Asks the computer every few seconds while the app is open. */
    private val poll = object : Runnable {
        override fun run() {
            check()
            main.postDelayed(this, POLL_MS)
        }
    }

    /** A number scanned from a QR code on the computer's screen; shown on the Dial screen. */
    var scanned: DialItem? = null
        private set

    /** One scanner for both kinds of QR code: the pairing code and a number to dial. */
    private val scanner = registerForActivityResult(ScanContract()) { result ->
        val text = result.contents ?: return@registerForActivityResult
        val item = DialQr.parse(text)
        when {
            Pairing.parse(text) != null -> usePairing(text)
            item != null -> {
                scanned = item
                nav.selectedItemId = R.id.nav_dial
                redraw()
            }
            else -> toast(R.string.bad_code)
        }
    }

    /** What was sent to the computer's sale screen lately, newest first. */
    val sellLog = ArrayDeque<SellEntry>()

    /** Product barcodes, one after another until the owner goes back. */
    private val barcodeScanner = registerForActivityResult(ScanContract()) { result ->
        val code = result.contents?.trim().orEmpty()
        if (code.isEmpty()) return@registerForActivityResult
        sendToPos("barcode", listOf(code))
        scanBarcode()
    }

    private val micPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { redraw() }

    private val smsPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            redraw()
            // Android blocks this permission for apps installed from a file until the owner
            // allows "restricted settings": explain how, instead of failing silently.
            if (!granted) explainBlockedPermission()
        }

    private val notifyPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { redraw() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(R.layout.activity_main)
        prefs = Prefs(this)
        // The notice found earlier, unless that version has been installed since.
        update = prefs.savedUpdate
            ?.takeIf { Updater.compareVersions(it.version, BuildConfig.VERSION_NAME) > 0 }
        pill = findViewById(R.id.pill)
        nav = findViewById(R.id.nav)

        // The navy header runs up behind the status bar; its content starts below it.
        val header = findViewById<View>(R.id.header)
        val basePadding = header.paddingTop
        ViewCompat.setOnApplyWindowInsetsListener(header) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.updatePadding(top = basePadding + bars.top)
            insets
        }

        if (savedInstanceState == null) {
            supportFragmentManager.beginTransaction()
                .add(R.id.content, HomeScreen(), TAG_HOME)
                .add(R.id.content, DialScreen(), TAG_DIAL)
                .add(R.id.content, MessagesScreen(), TAG_MESSAGES)
                .add(R.id.content, SettingsScreen(), TAG_SETTINGS)
                .commitNow()
        } else {
            current = savedInstanceState.getString(KEY_TAB, TAG_HOME)
        }
        // A window restored by an older version of the app has no Sell screen yet.
        if (supportFragmentManager.findFragmentByTag(TAG_SELL) == null) {
            supportFragmentManager.beginTransaction()
                .add(R.id.content, SellScreen(), TAG_SELL)
                .commitNow()
        }
        show(current)
        nav.setOnItemSelectedListener { item ->
            show(
                when (item.itemId) {
                    R.id.nav_sell -> TAG_SELL
                    R.id.nav_dial -> TAG_DIAL
                    R.id.nav_messages -> TAG_MESSAGES
                    R.id.nav_settings -> TAG_SETTINGS
                    else -> TAG_HOME
                },
            )
            true
        }
        redraw()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(KEY_TAB, current)
    }

    override fun onResume() {
        super.onResume()
        // The background link (codes to dial, waiting SMS) runs whenever the phone is paired.
        BridgeService.start(this)
        main.post(poll)
        checkForUpdate(manual = false)
    }

    override fun onPause() {
        super.onPause()
        main.removeCallbacks(poll)
    }

    override fun onDestroy() {
        super.onDestroy()
        worker.shutdownNow()
        updates.shutdownNow()
    }

    // ───────── navigation ─────────

    private fun show(tag: String) {
        current = tag
        val fm = supportFragmentManager
        val tx = fm.beginTransaction()
        for (t in TAGS) {
            val fragment = fm.findFragmentByTag(t) ?: continue
            if (t == tag) tx.show(fragment) else tx.hide(fragment)
        }
        tx.commitNow()
    }

    fun showHome() {
        nav.selectedItemId = R.id.nav_home
    }

    /** Redraws the header and the screen that is open. */
    private fun redraw() {
        val paired = prefs.pairing != null
        val answer = hello
        val (label, tone) = when {
            !paired -> R.string.pill_off to Tone.NEUTRAL
            answer == null -> R.string.pill_search to Tone.NEUTRAL
            answer is Hello.Connected -> R.string.pill_connected to Tone.OK
            answer is Hello.Unreachable -> R.string.pill_search to Tone.WARN
            else -> R.string.pill_problem to Tone.BAD
        }
        pill.setText(label)
        pill.setTextColor(ContextCompat.getColor(this, tone.foreground))
        pill.backgroundTintList = ColorStateList.valueOf(ContextCompat.getColor(this, tone.background))

        // A number on the Dial tab when a code is waiting.
        val codes = BridgeService.waiting.size
        nav.getOrCreateBadge(R.id.nav_dial).apply {
            isVisible = codes > 0
            number = codes
        }
        (supportFragmentManager.findFragmentByTag(current) as? Screen)?.refresh()
    }

    // ───────── talking to the computer ─────────

    private fun check() {
        val pairing = prefs.pairing
        worker.execute {
            val answer = pairing?.let { BridgeClient.hello(it) }
            if (answer is Hello.Connected) {
                prefs.lastOkAt = System.currentTimeMillis()
                // The computer is there: hand over anything that was waiting.
                Forwarder.flush(applicationContext)
            }
            val waiting = Outbox.get(applicationContext).count()
            main.post {
                // Only use the answer if it is still about the computer we are paired with.
                if (prefs.pairing == pairing) hello = answer
                waitingSms = waiting
                redraw()
            }
        }
    }

    /** A scanned or typed address. */
    private fun usePairing(text: String) {
        val pairing = Pairing.parse(text)
        if (pairing == null) {
            toast(R.string.bad_code)
            return
        }
        prefs.pairing = pairing
        hello = null
        BridgeService.start(this)
        toast(R.string.paired)
        redraw()
        check()
    }

    fun scanQr() {
        scanner.launch(
            ScanOptions()
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                .setPrompt(getString(R.string.scan_prompt))
                .setBeepEnabled(false)
                .setOrientationLocked(true),
        )
    }

    // ───────── help at the counter: barcode and voice ─────────

    fun scanBarcode() {
        barcodeScanner.launch(
            ScanOptions()
                // Printed barcodes, and the shop's own QR labels made on the computer.
                .setDesiredBarcodeFormats(ScanOptions.ONE_D_CODE_TYPES + ScanOptions.QR_CODE)
                .setPrompt(getString(R.string.sell_scan_prompt))
                .setBeepEnabled(true)
                .setOrientationLocked(true),
        )
    }

    fun micAllowed(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED

    fun requestMic() = micPermission.launch(Manifest.permission.RECORD_AUDIO)

    /** Sends a barcode or spoken words to the sale screen on the computer. */
    fun sendToPos(kind: String, texts: List<String>) {
        val first = texts.firstOrNull() ?: return
        val pairing = prefs.pairing
        worker.execute {
            val ok = pairing != null && BridgeClient.sendPos(pairing, kind, texts)
            main.post {
                sellLog.addFirst(SellEntry(first, ok))
                while (sellLog.size > SELL_LOG_MAX) sellLog.removeLast()
                if (!ok) toast(R.string.sell_send_failed)
                redraw()
            }
        }
    }

    fun clearScanned() {
        scanned = null
        redraw()
    }

    fun askAddress() {
        val box = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setText(prefs.pairing?.url ?: "http://")
            setSelection(text.length)
        }
        MaterialAlertDialogBuilder(this)
            .setTitle(R.string.type_address)
            .setMessage(R.string.type_address_help)
            .setView(padded(box))
            .setPositiveButton(R.string.ok) { _, _ -> usePairing(box.text.toString()) }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    fun unpair() {
        MaterialAlertDialogBuilder(this)
            .setTitle(R.string.unpair_title)
            .setMessage(R.string.unpair_body)
            .setPositiveButton(R.string.set_unpair) { _, _ ->
                prefs.pairing = null
                hello = null
                stopService(Intent(this, BridgeService::class.java))
                toast(R.string.unpaired)
                redraw()
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    fun sendTest() {
        val pairing = prefs.pairing ?: return
        worker.execute {
            val ok = BridgeClient.sendSms(
                pairing,
                getString(R.string.app_name),
                getString(R.string.test_body) + " " + DateFormat.format("HH:mm:ss", Date()),
                System.currentTimeMillis(),
            )
            main.post { toast(if (ok) R.string.test_sent else R.string.test_failed) }
        }
    }

    // ───────── permissions ─────────

    fun smsAllowed(): Boolean =
        ContextCompat.checkSelfPermission(this, Manifest.permission.RECEIVE_SMS) ==
            PackageManager.PERMISSION_GRANTED

    fun notificationsAllowed(): Boolean = NotificationManagerCompat.from(this).areNotificationsEnabled()

    fun batterySpared(): Boolean =
        getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

    fun requestSms() {
        if (smsAllowed()) openAppSettings() else smsPermission.launch(Manifest.permission.RECEIVE_SMS)
    }

    fun requestNotifications() {
        if (!notificationsAllowed() && Build.VERSION.SDK_INT >= 33) {
            notifyPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            startActivity(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, packageName),
            )
        }
    }

    fun fixBattery() {
        try {
            if (batterySpared()) {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            } else {
                startActivity(
                    Intent(
                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:$packageName"),
                    ),
                )
            }
        } catch (e: ActivityNotFoundException) {
            openAppSettings()
        }
    }

    private fun openAppSettings() {
        startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")),
        )
    }

    private fun explainBlockedPermission() {
        MaterialAlertDialogBuilder(this)
            .setTitle(R.string.sms_blocked_title)
            .setMessage(R.string.sms_blocked_body)
            .setPositiveButton(R.string.open_app_settings) { _, _ -> openAppSettings() }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    // ───────── senders ─────────

    private fun groupLabel(group: String): Int = when (group) {
        "bkash" -> R.string.group_bkash
        "nagad" -> R.string.group_nagad
        "rocket" -> R.string.group_rocket
        "upay" -> R.string.group_upay
        "othermfs" -> R.string.group_othermfs
        "gp" -> R.string.group_gp
        "robi" -> R.string.group_robi
        "banglalink" -> R.string.group_banglalink
        else -> R.string.group_teletalk
    }

    fun decisionLabel(decision: Decision): Int = when (decision) {
        Decision.FORWARD -> R.string.decision_FORWARD
        Decision.NOT_LISTED -> R.string.decision_NOT_LISTED
        Decision.SWITCHED_OFF -> R.string.decision_SWITCHED_OFF
        Decision.OTP -> R.string.decision_OTP
        Decision.NOT_RECHARGE -> R.string.decision_NOT_RECHARGE
    }

    /** Tick boxes for the sender groups. */
    fun chooseSenders() {
        val groups = SmsFilter.GROUPS
        val labels = groups.map { getString(groupLabel(it)) }.toTypedArray()
        val off = prefs.switchedOff.toMutableSet()
        val ticked = groups.map { it !in off }.toBooleanArray()
        MaterialAlertDialogBuilder(this)
            .setTitle(R.string.senders)
            .setMultiChoiceItems(labels, ticked) { _, which, on ->
                if (on) off.remove(groups[which]) else off.add(groups[which])
            }
            .setPositiveButton(R.string.ok) { _, _ ->
                prefs.switchedOff = off
                toast(R.string.saved)
                redraw()
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    /** A sender that is not on the list, typed by hand. */
    fun addSenders() {
        val box = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_TEXT
            setText(prefs.extraSenders.sorted().joinToString(", "))
        }
        MaterialAlertDialogBuilder(this)
            .setTitle(R.string.senders_add)
            .setMessage(R.string.senders_add_help)
            .setView(padded(box))
            .setPositiveButton(R.string.ok) { _, _ ->
                prefs.extraSenders = box.text.toString().split(',', '،', '\n')
                    .map { it.trim() }.filter { it.isNotEmpty() }.toSet()
                toast(R.string.saved)
                redraw()
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    // ───────── language and about ─────────

    private fun languageTag(): String = AppCompatDelegate.getApplicationLocales().toLanguageTags()

    fun languageLabel(): Int = when {
        languageTag().startsWith("bn") -> R.string.lang_bn
        languageTag().startsWith("en") -> R.string.lang_en
        else -> R.string.lang_system
    }

    fun chooseLanguage() {
        val tags = listOf("", "bn", "en")
        val labels = arrayOf(
            getString(R.string.lang_system),
            getString(R.string.lang_bn),
            getString(R.string.lang_en),
        )
        val now = tags.indexOfFirst { it.isNotEmpty() && languageTag().startsWith(it) }.coerceAtLeast(0)
        MaterialAlertDialogBuilder(this)
            .setTitle(R.string.set_language)
            .setSingleChoiceItems(labels, now) { dialog, which ->
                dialog.dismiss()
                // The window is rebuilt in the chosen language.
                AppCompatDelegate.setApplicationLocales(
                    if (tags[which].isEmpty()) LocaleListCompat.getEmptyLocaleList()
                    else LocaleListCompat.forLanguageTags(tags[which]),
                )
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    fun showPrivacy() {
        MaterialAlertDialogBuilder(this)
            .setTitle(R.string.set_privacy)
            .setMessage(R.string.privacy_body)
            .setPositiveButton(R.string.ok, null)
            .show()
    }

    // ───────── updates of this app ─────────

    /**
     * Asks GitHub for a newer version: by itself at most once a day when the app is opened,
     * or at once when the owner asks. Without internet nothing happens.
     */
    fun checkForUpdate(manual: Boolean) {
        val now = System.currentTimeMillis()
        if (!manual && now - prefs.updateCheckedAt < UPDATE_CHECK_EVERY_MS) return
        if (manual) toast(R.string.update_checking)
        updates.execute {
            val result = Updater.check(BuildConfig.VERSION_NAME)
            main.post {
                when (result) {
                    is Updater.Result.Found -> {
                        update = result.update
                        prefs.savedUpdate = result.update
                        prefs.updateCheckedAt = now
                        if (manual) {
                            Toast.makeText(
                                this,
                                getString(R.string.update_found, num(result.update.version)),
                                Toast.LENGTH_LONG,
                            ).show()
                        }
                    }
                    Updater.Result.UpToDate -> {
                        update = null
                        prefs.savedUpdate = null
                        prefs.updateCheckedAt = now
                        if (manual) toast(R.string.update_none)
                    }
                    // Not noted as checked: it is tried again the next time the app is opened.
                    Updater.Result.Failed -> if (manual) toast(R.string.update_check_failed)
                }
                redraw()
            }
        }
    }

    /** Downloads the newer version and hands it to Android's installer. */
    fun installUpdate() {
        val wanted = update ?: return
        if (updateProgress != null) return
        updateProgress = 0
        redraw()
        updates.execute {
            val file = Updater.download(wanted, File(cacheDir, "updates")) { percent ->
                main.post {
                    updateProgress = percent
                    redraw()
                }
            }
            main.post {
                updateProgress = null
                redraw()
                if (file == null) toast(R.string.update_failed) else openInstaller(file)
            }
        }
    }

    private fun openInstaller(apk: File) {
        try {
            startActivity(
                Intent(Intent.ACTION_VIEW)
                    .setDataAndType(
                        FileProvider.getUriForFile(this, "$packageName.files", apk),
                        "application/vnd.android.package-archive",
                    )
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            toast(R.string.update_install_hint)
        } catch (e: ActivityNotFoundException) {
            toast(R.string.update_install_failed)
        } catch (e: IllegalArgumentException) {
            toast(R.string.update_install_failed)
        }
    }

    // ───────── small helpers ─────────

    fun time(ms: Long): CharSequence =
        if (ms == 0L) getString(R.string.never)
        else num(DateFormat.format("dd/MM/yyyy HH:mm", Date(ms)).toString())

    /** Numbers in Bangla digits when the app is shown in Bangla (everything but English). */
    fun num(text: String): String {
        if (resources.configuration.locales[0].language == "en") return text
        return text.map { if (it in '0'..'9') BANGLA_DIGITS[it - '0'] else it }.joinToString("")
    }

    fun num(value: Number): String = num(value.toString())

    /** A text box with room at the sides, for use inside a dialog. */
    private fun padded(box: View): View {
        val pad = (20 * resources.displayMetrics.density).toInt()
        return FrameLayout(this).apply {
            setPadding(pad, 0, pad, 0)
            addView(box)
        }
    }

    private fun toast(text: Int) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    private companion object {
        const val POLL_MS = 4000L
        const val UPDATE_CHECK_EVERY_MS = 24L * 60 * 60 * 1000
        const val BANGLA_DIGITS = "০১২৩৪৫৬৭৮৯"
        const val KEY_TAB = "tab"
        const val TAG_HOME = "home"
        const val TAG_SELL = "sell"
        const val SELL_LOG_MAX = 6
        const val TAG_DIAL = "dial"
        const val TAG_MESSAGES = "messages"
        const val TAG_SETTINGS = "settings"
        val TAGS = listOf(TAG_HOME, TAG_SELL, TAG_DIAL, TAG_MESSAGES, TAG_SETTINGS)
    }
}
