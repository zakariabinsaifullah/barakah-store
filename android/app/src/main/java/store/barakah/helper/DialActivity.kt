package store.barakah.helper

import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/**
 * Opened by tapping a "code to dial" notification or row. It has no screen of its own: it
 * opens the phone's dialler with the code typed in, tells the computer, and closes.
 * It never calls: the person looks at the code, adds the PIN and presses call.
 */
class DialActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getStringExtra(EXTRA_ID)
        val code = intent.getStringExtra(EXTRA_DIAL)
        if (id.isNullOrEmpty() || code.isNullOrEmpty()) return finish()

        if (!Dialler.open(this, code, intent.getStringExtra(EXTRA_NUMBER).orEmpty())) return finish()
        getSystemService(NotificationManager::class.java).cancel(id.hashCode())
        val pairing = Prefs(this).pairing
        if (pairing != null) Thread { BridgeClient.done(pairing, id) }.start()
        finish()
    }

    companion object {
        private const val EXTRA_ID = "id"
        private const val EXTRA_DIAL = "dial"
        private const val EXTRA_NUMBER = "number"

        fun intent(context: Context, item: DialItem): Intent =
            Intent(context, DialActivity::class.java)
                .putExtra(EXTRA_ID, item.id)
                .putExtra(EXTRA_DIAL, item.dial)
                .putExtra(EXTRA_NUMBER, item.title)
                // Each item needs its own intent, or Android would reuse the first one.
                .setData(Uri.parse("helper://dial/${Uri.encode(item.id)}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
