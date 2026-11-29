package store.barakah.helper

import androidx.fragment.app.Fragment

/** One of the four screens under the bottom navigation. */
abstract class Screen(layout: Int) : Fragment(layout) {
    protected val host: MainActivity get() = requireActivity() as MainActivity

    /** Redraws the screen from the current state. Called every few seconds while it is open. */
    abstract fun refresh()

    override fun onResume() {
        super.onResume()
        refresh()
    }

    override fun onHiddenChanged(hidden: Boolean) {
        super.onHiddenChanged(hidden)
        if (!hidden && view != null) refresh()
    }
}

/** The colours that go with good news, a warning, a problem, or nothing to report. */
enum class Tone(val foreground: Int, val background: Int) {
    OK(R.color.ok, R.color.ok_bg),
    WARN(R.color.warn, R.color.warn_bg),
    BAD(R.color.bad, R.color.bad_bg),
    NEUTRAL(R.color.muted, R.color.neutral_bg),
}
