package store.barakah.helper

import android.content.res.ColorStateList
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat

/**
 * SMS forwarding: is it on, how many are waiting and sent, and the last few messages that
 * arrived with what was decided for each. Only the sender and the time; never the text.
 */
class MessagesScreen : Screen(R.layout.fragment_messages) {

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        view.findViewById<View>(R.id.sms_grant).setOnClickListener { host.requestSms() }
    }

    override fun refresh() {
        val v = view ?: return
        val ctx = requireContext()
        val allowed = host.smsAllowed()
        v.findViewById<TextView>(R.id.sms_state).apply {
            setText(if (allowed) R.string.sms_on else R.string.sms_off)
            setTextColor(ContextCompat.getColor(ctx, if (allowed) R.color.muted else R.color.bad))
        }
        v.findViewById<View>(R.id.sms_grant).visibility = if (allowed) View.GONE else View.VISIBLE
        v.findViewById<TextView>(R.id.msg_waiting).text = host.num(host.waitingSms)
        v.findViewById<TextView>(R.id.msg_sent).text = host.num(host.prefs.sentCount)
        v.findViewById<TextView>(R.id.msg_last).text =
            getString(R.string.msg_last, host.time(host.prefs.lastSentAt))

        val seen = host.prefs.recent
        v.findViewById<View>(R.id.msg_empty).visibility =
            if (seen.isEmpty()) View.VISIBLE else View.GONE
        v.findViewById<View>(R.id.msg_card).visibility =
            if (seen.isEmpty()) View.GONE else View.VISIBLE

        val list = v.findViewById<LinearLayout>(R.id.msg_list)
        val key = seen.joinToString("|") { "${it.at}${it.sender}" }
        if (list.tag == key) return
        list.tag = key
        list.removeAllViews()
        val inflater = LayoutInflater.from(ctx)
        val hairline = resources.displayMetrics.density.toInt().coerceAtLeast(1)
        seen.forEachIndexed { index, s ->
            if (index > 0) {
                list.addView(
                    View(ctx).apply { setBackgroundColor(ContextCompat.getColor(ctx, R.color.line)) },
                    LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, hairline),
                )
            }
            val row = inflater.inflate(R.layout.item_message, list, false)
            row.findViewById<TextView>(R.id.item_sender).text = s.sender
            row.findViewById<TextView>(R.id.item_time).text = host.time(s.at)
            val tone = when (s.decision) {
                Decision.FORWARD -> Tone.OK
                Decision.OTP -> Tone.WARN
                else -> Tone.NEUTRAL
            }
            row.findViewById<TextView>(R.id.item_chip).apply {
                setText(host.decisionLabel(s.decision))
                setTextColor(ContextCompat.getColor(ctx, tone.foreground))
                backgroundTintList =
                    ColorStateList.valueOf(ContextCompat.getColor(ctx, tone.background))
            }
            list.addView(row)
        }
    }
}
