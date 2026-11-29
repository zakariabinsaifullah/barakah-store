package store.barakah.helper

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast

/** Opening the phone's dialler and copying a number: shared by every "code to dial". */
object Dialler {
    /**
     * Opens the dialler with `code` typed in; with no code, with the number itself. It never
     * calls. When the code does not carry the number, the number is copied so it can be
     * pasted into the provider's menu. Returns false when the phone has no dialler.
     */
    fun open(context: Context, code: String, number: String): Boolean {
        val digits = number.filter { it.isDigit() }
        val dial = code.ifBlank { digits }
        try {
            context.startActivity(
                Intent(Intent.ACTION_DIAL, Uri.parse(DialItems.telUri(dial)))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(context, R.string.no_dialler, Toast.LENGTH_LONG).show()
            return false
        }
        if (digits.length >= 10 && !dial.contains(digits)) {
            copy(context, digits, context.getString(R.string.dial_copied_paste, digits))
        }
        return true
    }

    fun copy(context: Context, number: String, message: String) {
        context.getSystemService(ClipboardManager::class.java)
            .setPrimaryClip(ClipData.newPlainText("number", number))
        Toast.makeText(context, message, Toast.LENGTH_LONG).show()
    }
}
