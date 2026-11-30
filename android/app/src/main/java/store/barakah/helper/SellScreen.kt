package store.barakah.helper

import android.annotation.SuppressLint
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.MotionEvent
import android.view.View
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton

/**
 * Help at the counter (PLAN §21): scan a product's barcode with the phone camera, or hold a
 * button and say the product's name. Either one is sent to the sale screen that is open on
 * the shop computer, where it only FINDS the product; a person there puts it in the cart.
 *
 * Speech is turned into text by Android's own speech service. The microphone listens only
 * while the button is held down.
 */
class SellScreen : Screen(R.layout.fragment_sell) {
    private var recognizer: SpeechRecognizer? = null
    private var listening = false
    private lateinit var talk: MaterialButton
    private lateinit var heard: TextView

    @SuppressLint("ClickableViewAccessibility")
    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        talk = view.findViewById(R.id.sell_talk)
        heard = view.findViewById(R.id.sell_heard)
        view.findViewById<View>(R.id.sell_scan).setOnClickListener { host.scanBarcode() }
        talk.setOnTouchListener { button, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> startListening()
                MotionEvent.ACTION_UP -> {
                    stopListening()
                    button.performClick()
                }
                MotionEvent.ACTION_CANCEL -> stopListening()
            }
            true
        }
    }

    override fun onDestroyView() {
        recognizer?.destroy()
        recognizer = null
        listening = false
        super.onDestroyView()
    }

    override fun onHiddenChanged(hidden: Boolean) {
        super.onHiddenChanged(hidden)
        if (hidden) stopListening()
    }

    private fun startListening() {
        if (listening) return
        if (!host.micAllowed()) {
            host.requestMic()
            return
        }
        val context = requireContext()
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            say(R.string.sell_voice_unavailable, Tone.BAD)
            return
        }
        val speech = recognizer ?: SpeechRecognizer.createSpeechRecognizer(context).also {
            it.setRecognitionListener(listener)
            recognizer = it
        }
        listening = true
        showListening()
        speech.startListening(
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(
                    RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                    RecognizerIntent.LANGUAGE_MODEL_FREE_FORM,
                )
                // Bangla as spoken in Bangladesh: "নাপা", "মসুর ডাল". English brand names come
                // out in Bangla letters, which the computer's sounds-like search understands.
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "bn-BD")
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "bn-BD")
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 4)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName),
        )
    }

    /** Button released: finish hearing and let the result come. */
    private fun stopListening() {
        if (!listening) return
        recognizer?.stopListening()
    }

    private fun finished() {
        listening = false
        showListening()
    }

    private fun showListening() {
        if (view == null) return
        talk.setText(if (listening) R.string.sell_talk_listening else R.string.sell_talk)
        talk.alpha = if (listening) 0.85f else 1f
        if (listening) say(R.string.sell_talk_hint, Tone.NEUTRAL)
    }

    private fun say(text: Int, tone: Tone, vararg args: Any) {
        if (view == null) return
        heard.text = getString(text, *args)
        heard.setTextColor(ContextCompat.getColor(requireContext(), tone.foreground))
    }

    private fun words(bundle: Bundle?): List<String> =
        bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
            ?.map { it.trim() }?.filter { it.isNotEmpty() }.orEmpty()

    private val listener = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit

        override fun onPartialResults(partialResults: Bundle?) {
            val soFar = words(partialResults).firstOrNull() ?: return
            if (view != null) {
                heard.text = soFar
                heard.setTextColor(ContextCompat.getColor(requireContext(), R.color.ink))
            }
        }

        override fun onResults(results: Bundle?) {
            finished()
            val all = words(results)
            if (all.isEmpty()) {
                say(R.string.sell_heard_none, Tone.WARN)
                return
            }
            if (view != null) {
                heard.text = all.first()
                heard.setTextColor(ContextCompat.getColor(requireContext(), R.color.ink))
            }
            host.sendToPos("voice", all)
        }

        override fun onError(error: Int) {
            finished()
            when (error) {
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                    say(R.string.sell_heard_none, Tone.WARN)
                SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
                SpeechRecognizer.ERROR_SERVER, ERROR_LANGUAGE_NOT_SUPPORTED,
                ERROR_LANGUAGE_UNAVAILABLE,
                -> say(R.string.sell_voice_network, Tone.BAD)
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                    say(R.string.sell_mic_needed, Tone.BAD)
                // Released before anything was said, or pressed twice quickly.
                SpeechRecognizer.ERROR_CLIENT, SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
                    say(R.string.sell_heard_none, Tone.WARN)
                else -> say(R.string.sell_voice_error, Tone.BAD, error)
            }
        }
    }

    override fun refresh() {
        val v = view ?: return
        val connected = host.hello is Hello.Connected
        v.findViewById<TextView>(R.id.sell_state).apply {
            setText(if (connected) R.string.sell_help else R.string.sell_not_connected)
            setTextColor(
                ContextCompat.getColor(requireContext(), if (connected) R.color.muted else R.color.bad),
            )
        }
        val log = host.sellLog
        v.findViewById<TextView>(R.id.sell_log).text =
            if (log.isEmpty()) {
                getString(R.string.sell_log_empty)
            } else {
                log.joinToString("\n") { entry ->
                    getString(if (entry.sent) R.string.sell_sent else R.string.sell_failed, entry.text)
                }
            }
    }

    private companion object {
        // SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED / _UNAVAILABLE (added in Android 12).
        const val ERROR_LANGUAGE_NOT_SUPPORTED = 12
        const val ERROR_LANGUAGE_UNAVAILABLE = 13
    }
}

/** Something sent to the computer's sale screen, and whether the computer took it. */
data class SellEntry(val text: String, val sent: Boolean)
