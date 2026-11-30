package store.barakah.helper

import android.content.res.ColorStateList
import android.os.Bundle
import android.view.View
import android.widget.ImageView
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton

/** Home: is the phone connected, the three numbers that matter, and what is left to set up. */
class HomeScreen : Screen(R.layout.fragment_home) {

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        view.findViewById<View>(R.id.home_scan).setOnClickListener { host.scanQr() }
        view.findViewById<View>(R.id.send_test).setOnClickListener { host.sendTest() }
        view.findViewById<View>(R.id.update_now).setOnClickListener { host.installUpdate() }
    }

    override fun refresh() {
        val v = view ?: return
        val ctx = requireContext()
        val paired = host.prefs.pairing != null
        val hello = host.hello

        // A newer version of the app
        val update = host.update
        v.findViewById<View>(R.id.update_card).visibility =
            if (update == null) View.GONE else View.VISIBLE
        if (update != null) {
            v.findViewById<TextView>(R.id.update_title).text =
                getString(R.string.update_title, host.num(update.version))
            v.findViewById<TextView>(R.id.update_text).text =
                getString(R.string.update_text, host.num(BuildConfig.VERSION_NAME))
            val progress = host.updateProgress
            v.findViewById<MaterialButton>(R.id.update_now).apply {
                isEnabled = progress == null
                text = when {
                    progress == null -> getString(R.string.update_now)
                    progress < 0 -> getString(R.string.update_downloading_plain)
                    else -> getString(R.string.update_downloading, host.num(progress))
                }
            }
        }

        // Connection card
        val (title, text, tone) = when {
            !paired -> Triple(R.string.status_not_paired, R.string.help_not_paired, Tone.NEUTRAL)
            hello == null -> Triple(R.string.status_checking, R.string.help_checking, Tone.NEUTRAL)
            hello is Hello.Connected ->
                Triple(R.string.status_connected, R.string.help_connected, Tone.OK)
            hello is Hello.WrongCode ->
                Triple(R.string.status_wrong_code, R.string.help_wrong_code, Tone.BAD)
            hello is Hello.NotOurs ->
                Triple(R.string.status_not_ours, R.string.help_not_ours, Tone.BAD)
            else -> Triple(R.string.status_unreachable, R.string.help_unreachable, Tone.WARN)
        }
        v.findViewById<TextView>(R.id.hero_title).setText(title)
        v.findViewById<TextView>(R.id.hero_text).setText(text)
        v.findViewById<View>(R.id.hero_badge).backgroundTintList =
            ColorStateList.valueOf(ContextCompat.getColor(ctx, tone.background))
        v.findViewById<ImageView>(R.id.hero_icon).apply {
            setImageResource(if (tone == Tone.OK) R.drawable.ic_check else R.drawable.ic_alert)
            imageTintList = ColorStateList.valueOf(ContextCompat.getColor(ctx, tone.foreground))
        }
        // The big scan button is only shown when a scan is what is needed.
        v.findViewById<MaterialButton>(R.id.home_scan).apply {
            val fine = hello is Hello.Connected || (paired && hello == null)
            visibility = if (fine) View.GONE else View.VISIBLE
            setText(if (paired) R.string.scan_again else R.string.scan_qr)
        }

        // Numbers
        v.findViewById<TextView>(R.id.stat_codes).text = host.num(BridgeService.waiting.size)
        v.findViewById<TextView>(R.id.stat_waiting).text = host.num(host.waitingSms)
        v.findViewById<TextView>(R.id.stat_sent).text = host.num(host.prefs.sentCount)

        // Setup checklist
        check(v, R.id.check_pair, R.string.check_pair, R.string.check_pair_todo, paired, R.string.action_scan) {
            host.scanQr()
        }
        check(
            v, R.id.check_sms, R.string.check_sms, R.string.check_sms_todo,
            host.smsAllowed(), R.string.action_allow,
        ) { host.requestSms() }
        check(
            v, R.id.check_notify, R.string.check_notify, R.string.check_notify_todo,
            host.notificationsAllowed(), R.string.action_allow,
        ) { host.requestNotifications() }
        check(
            v, R.id.check_battery, R.string.check_battery, R.string.check_battery_todo,
            host.batterySpared(), R.string.action_fix,
        ) { host.fixBattery() }

        v.findViewById<View>(R.id.send_test).isEnabled = hello is Hello.Connected
    }

    private fun check(
        root: View,
        rowId: Int,
        title: Int,
        todo: Int,
        done: Boolean,
        actionLabel: Int,
        action: () -> Unit,
    ) {
        val row = root.findViewById<View>(rowId)
        val ctx = requireContext()
        row.findViewById<TextView>(R.id.row_title).setText(title)
        row.findViewById<TextView>(R.id.row_sub).setText(if (done) R.string.check_done else todo)
        row.findViewById<ImageView>(R.id.row_icon).apply {
            setImageResource(if (done) R.drawable.ic_check else R.drawable.ic_alert)
            imageTintList = ColorStateList.valueOf(
                ContextCompat.getColor(ctx, if (done) R.color.ok else R.color.warn),
            )
        }
        row.findViewById<MaterialButton>(R.id.row_action).apply {
            visibility = if (done) View.GONE else View.VISIBLE
            setText(actionLabel)
            setOnClickListener { action() }
        }
    }
}
