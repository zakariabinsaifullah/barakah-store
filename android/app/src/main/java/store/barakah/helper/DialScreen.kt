package store.barakah.helper

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

/**
 * The codes to dial: those the shop computer sent over Wi-Fi, and one scanned from a QR code
 * on its screen. Tapping one opens the phone's dialler; the number can also be copied.
 */
class DialScreen : Screen(R.layout.fragment_dial) {

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        view.findViewById<View>(R.id.dial_scan).setOnClickListener { host.scanQr() }
    }

    override fun refresh() {
        val v = view ?: return
        val scanned = host.scanned
        val items = listOfNotNull(scanned) + BridgeService.waiting
        v.findViewById<View>(R.id.dial_empty).visibility =
            if (items.isEmpty()) View.VISIBLE else View.GONE

        val list = v.findViewById<LinearLayout>(R.id.dial_list)
        // Rebuild the cards only when what is shown has changed.
        val key = items.joinToString("|") { "${it.id}:${it.title}:${it.dial}" }
        if (list.tag == key) return
        list.tag = key
        list.removeAllViews()
        val inflater = LayoutInflater.from(requireContext())
        for (item in items) {
            val fromScan = item === scanned
            val card = inflater.inflate(R.layout.item_dial, list, false)
            card.findViewById<TextView>(R.id.item_title).text =
                item.title.ifBlank { getString(R.string.dial_title) }
            val sub = listOf(
                if (fromScan) getString(R.string.dial_scanned) else "",
                item.sub,
                item.dial,
            ).filter { it.isNotBlank() }.joinToString("\n")
            card.findViewById<TextView>(R.id.item_sub).apply {
                text = sub
                visibility = if (sub.isBlank()) View.GONE else View.VISIBLE
            }
            card.findViewById<View>(R.id.item_open).setOnClickListener {
                if (fromScan) {
                    Dialler.open(requireContext(), item.dial, item.title)
                } else {
                    startActivity(DialActivity.intent(requireContext(), item))
                }
            }
            // For mobile banking the number is typed inside the provider's menu or app:
            // copying it means it can be pasted instead of typed again.
            val number = item.title.filter { it.isDigit() }
            card.findViewById<View>(R.id.item_copy).apply {
                visibility = if (number.length >= 10) View.VISIBLE else View.GONE
                setOnClickListener {
                    Dialler.copy(requireContext(), number, getString(R.string.dial_copied))
                }
            }
            card.findViewById<View>(R.id.item_close).apply {
                visibility = if (fromScan) View.VISIBLE else View.GONE
                setOnClickListener { host.clearScanned() }
            }
            list.addView(card)
        }
    }
}
