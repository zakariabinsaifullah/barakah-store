package store.barakah.helper

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.View
import android.widget.TextView
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton
import com.google.android.material.button.MaterialButtonToggleGroup

/**
 * Help at the counter (PLAN §21): scan a product's barcode or the shop's own QR label with the
 * phone camera, or tap a button and say the product's name. Either one is sent to the sale
 * screen that is open on the shop computer, where it only FINDS the product; a person there
 * puts it in the cart.
 *
 * Speech is turned into text by Android's own speech service, in Bangla or English as chosen.
 * The microphone listens from the tap until the words are sent: by itself when the person
 * stops speaking, or at once with "stop and send". "Cancel" throws away what was heard.
 * (Android's speech service cannot pause; stop and start again instead.)
 */
class SellScreen : Screen(R.layout.fragment_sell) {
    private var recognizer: SpeechRecognizer? = null
    private var listening = false
    private lateinit var talk: MaterialButton
    private lateinit var listeningRow: View
    private lateinit var send: MaterialButton
    private lateinit var heard: TextView
    private lateinit var liveText: TextView
    private lateinit var liveDot: View
    private var pulse: ObjectAnimator? = null

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        talk = view.findViewById(R.id.sell_talk)
        listeningRow = view.findViewById(R.id.sell_listening)
        heard = view.findViewById(R.id.sell_heard)
        liveText = view.findViewById(R.id.sell_live_text)
        liveDot = view.findViewById(R.id.sell_live_dot)
        view.findViewById<View>(R.id.sell_scan).setOnClickListener { host.scanBarcode() }
        talk.setOnClickListener { startListening() }
        send = view.findViewById(R.id.sell_stop)
        send.setOnClickListener { stopListening() }
        view.findViewById<View>(R.id.sell_cancel).setOnClickListener { cancelListening() }

        val lang = view.findViewById<MaterialButtonToggleGroup>(R.id.sell_lang)
        lang.check(if (host.prefs.voiceLanguage == VOICE_ENGLISH) R.id.sell_lang_en else R.id.sell_lang_bn)
        lang.addOnButtonCheckedListener { _, id, checked ->
            if (!checked) return@addOnButtonCheckedListener
            // Words half heard in the other language are thrown away.
            if (listening) cancelListening(quiet = true)
            host.prefs.voiceLanguage = if (id == R.id.sell_lang_en) VOICE_ENGLISH else VOICE_BANGLA
            say(example(), Tone.NEUTRAL)
        }
        say(example(), Tone.NEUTRAL)
    }

    override fun onDestroyView() {
        pulse?.cancel()
        pulse = null
        recognizer?.destroy()
        recognizer = null
        listening = false
        super.onDestroyView()
    }

    override fun onHiddenChanged(hidden: Boolean) {
        super.onHiddenChanged(hidden)
        if (hidden) cancelListening(quiet = true)
    }

    override fun onPause() {
        // The microphone never stays on behind another app or a locked screen.
        cancelListening(quiet = true)
        super.onPause()
    }

    private fun example() =
        if (host.prefs.voiceLanguage == VOICE_ENGLISH) R.string.sell_hint_en else R.string.sell_talk_hint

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
        val language = host.prefs.voiceLanguage
        listening = true
        showListening()
        speech.startListening(
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(
                    RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                    RecognizerIntent.LANGUAGE_MODEL_FREE_FORM,
                )
                // Bangla: "নাপা", "মসুর ডাল"; English brand names said in Bangla come out in
                // Bangla letters, which the computer's sounds-like search still finds.
                // English: for names that are clearer said in English ("Wheel powder").
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, language)
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 4)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                // A short pause while thinking of the name should not end it (not every
                // speech service honours these).
                .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L)
                .putExtra(
                    RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS,
                    2000L,
                )
                .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName),
        )
    }

    /** "Stop and send": finish hearing now; the result comes and is sent. */
    private fun stopListening() {
        if (!listening) return
        // The words take a moment to come back; a second tap does nothing.
        send.isEnabled = false
        send.setText(R.string.sell_sending)
        recognizer?.stopListening()
    }

    /** "Cancel": stop hearing and send nothing. */
    private fun cancelListening(quiet: Boolean = false) {
        if (!listening) return
        recognizer?.cancel()
        finished()
        if (!quiet) say(R.string.sell_cancelled, Tone.WARN)
    }

    private fun finished() {
        listening = false
        showListening()
    }

    private fun showListening() {
        if (view == null) return
        talk.visibility = if (listening) View.GONE else View.VISIBLE
        listeningRow.visibility = if (listening) View.VISIBLE else View.GONE
        heard.visibility = if (listening) View.GONE else View.VISIBLE
        pulse?.cancel()
        liveDot.alpha = 1f
        liveDot.scaleX = 1f
        liveDot.scaleY = 1f
        send.isEnabled = true
        send.setText(R.string.sell_stop)
        if (listening) {
            liveText.text = ""
            liveText.setTypeface(null, Typeface.NORMAL)
            liveText.hint = getString(example())
            pulse = ObjectAnimator.ofFloat(liveDot, View.ALPHA, 1f, 0.3f).apply {
                duration = 700
                repeatMode = ValueAnimator.REVERSE
                repeatCount = ValueAnimator.INFINITE
                start()
            }
        }
    }

    /** The dot grows with the voice (speech services report about -2 … 10 dB). */
    private fun showLevel(rmsdB: Float) {
        if (view == null || !listening) return
        val scale = 1f + rmsdB.coerceIn(0f, 10f) / 10f
        liveDot.scaleX = scale
        liveDot.scaleY = scale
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
        override fun onRmsChanged(rmsdB: Float) = showLevel(rmsdB)
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit

        override fun onPartialResults(partialResults: Bundle?) {
            // After "cancel" some speech services still answer; that answer is thrown away.
            if (!listening) return
            val soFar = words(partialResults).firstOrNull() ?: return
            if (view != null) {
                liveText.text = soFar
                liveText.setTypeface(null, Typeface.BOLD)
            }
        }

        override fun onResults(results: Bundle?) {
            if (!listening) return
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
            if (!listening) return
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
