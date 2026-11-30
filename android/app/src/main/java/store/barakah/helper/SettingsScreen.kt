package store.barakah.helper

import android.os.Bundle
import android.view.View
import android.widget.TextView

/** Settings: the paired computer, which senders are forwarded, permissions, language, about. */
class SettingsScreen : Screen(R.layout.fragment_settings) {

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        fun tap(id: Int, action: () -> Unit) =
            view.findViewById<View>(id).setOnClickListener { action() }
        tap(R.id.set_scan) { host.scanQr() }
        tap(R.id.set_type) { host.askAddress() }
        tap(R.id.set_unpair) { host.unpair() }
        tap(R.id.set_senders) { host.chooseSenders() }
        tap(R.id.set_add_sender) { host.addSenders() }
        tap(R.id.set_sms) { host.requestSms() }
        tap(R.id.set_notify) { host.requestNotifications() }
        tap(R.id.set_battery) { host.fixBattery() }
        tap(R.id.set_language) { host.chooseLanguage() }
        tap(R.id.set_privacy) { host.showPrivacy() }
        // Rows that only show something have no arrow and do nothing when tapped.
        tap(R.id.set_about) {
            if (host.update != null) host.showHome() else host.checkForUpdate(manual = true)
        }
        for (id in listOf(R.id.set_computer)) {
            view.findViewById<View>(id).apply {
                isClickable = false
                findViewById<View>(R.id.row_chevron).visibility = View.GONE
            }
        }
    }

    private fun row(root: View, id: Int, title: CharSequence, sub: CharSequence) {
        val row = root.findViewById<View>(id)
        row.findViewById<TextView>(R.id.row_title).text = title
        row.findViewById<TextView>(R.id.row_sub).apply {
            text = sub
            visibility = if (sub.isEmpty()) View.GONE else View.VISIBLE
        }
    }

    override fun refresh() {
        val v = view ?: return
        val prefs = host.prefs
        val pairing = prefs.pairing

        // Computer
        val computer = if (pairing == null) {
            getString(R.string.computer_none)
        } else {
            val address = "${pairing.host}:${pairing.port}"
            val hello = host.hello
            val first = if (hello is Hello.Connected && hello.version.isNotEmpty()) {
                getString(R.string.computer_version, address, hello.version)
            } else {
                address
            }
            getString(R.string.computer_sub, first, host.time(prefs.lastOkAt))
        }
        row(v, R.id.set_computer, getString(R.string.set_computer), computer)
        row(
            v, R.id.set_scan,
            getString(if (pairing == null) R.string.scan_qr else R.string.scan_again),
            getString(R.string.set_scan_sub),
        )
        row(v, R.id.set_type, getString(R.string.type_address), getString(R.string.type_address_help))
        row(v, R.id.set_unpair, getString(R.string.set_unpair), getString(R.string.set_unpair_sub))
        v.findViewById<View>(R.id.set_unpair).visibility =
            if (pairing == null) View.GONE else View.VISIBLE

        // Messages
        val total = SmsFilter.GROUPS.size
        val on = total - prefs.switchedOff.count { it in SmsFilter.GROUPS }
        row(v, R.id.set_senders, getString(R.string.senders), host.num(getString(R.string.senders_on, total, on)))
        row(
            v, R.id.set_add_sender, getString(R.string.senders_add),
            prefs.extraSenders.sorted().joinToString(", ").ifEmpty { getString(R.string.senders_none) },
        )

        // Permissions
        fun state(ok: Boolean) = getString(if (ok) R.string.perm_on else R.string.perm_off)
        row(v, R.id.set_sms, getString(R.string.check_sms), state(host.smsAllowed()))
        row(v, R.id.set_notify, getString(R.string.check_notify), state(host.notificationsAllowed()))
        row(v, R.id.set_battery, getString(R.string.check_battery), state(host.batterySpared()))

        // App
        row(v, R.id.set_language, getString(R.string.set_language), getString(host.languageLabel()))
        row(v, R.id.set_privacy, getString(R.string.set_privacy), getString(R.string.set_privacy_sub))
        val newer = host.update
        row(
            v, R.id.set_about, getString(R.string.set_update),
            host.num(
                if (newer == null) {
                    getString(R.string.set_update_sub, BuildConfig.VERSION_NAME)
                } else {
                    getString(R.string.set_update_ready, BuildConfig.VERSION_NAME, newer.version)
                },
            ),
        )
    }
}
