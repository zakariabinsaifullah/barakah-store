package store.barakah.helper

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony

/**
 * Android hands every incoming SMS (from either SIM) to this receiver, also when the app is
 * not open. Messages the filter lets through are put in the waiting list and sent to the shop
 * computer; everything else is left alone. The app never reads old messages.
 */
class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        // A long message arrives in several parts from the same sender: join them again.
        val bySender = LinkedHashMap<String, StringBuilder>()
        var at = System.currentTimeMillis()
        for (part in parts) {
            val sender = part.displayOriginatingAddress ?: continue
            bySender.getOrPut(sender) { StringBuilder() }.append(part.displayMessageBody ?: "")
            if (part.timestampMillis > 0) at = minOf(at, part.timestampMillis)
        }

        val prefs = Prefs(context)
        var queued = false
        for ((sender, text) in bySender) {
            val body = text.toString().trim()
            if (body.isEmpty()) continue
            val decision = SmsFilter.decide(sender, body, prefs.switchedOff, prefs.extraSenders)
            prefs.noteSeen(sender, decision, System.currentTimeMillis())
            if (decision == Decision.FORWARD) {
                Outbox.get(context).add(sender, body, at)
                queued = true
            }
        }
        if (!queued) return

        Forwarder.schedule(context)
        // Also try straight away: Android allows a receiver a few seconds of work.
        val pending = goAsync()
        Thread {
            try {
                Forwarder.flush(context.applicationContext)
            } finally {
                pending.finish()
            }
        }.start()
    }
}
