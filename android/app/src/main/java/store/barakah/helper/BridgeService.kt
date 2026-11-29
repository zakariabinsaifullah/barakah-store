package store.barakah.helper

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/**
 * Keeps a quiet link to the shop computer while the phone is paired:
 *  - asks every few seconds whether a code is waiting to be dialled, and shows each one as a
 *    notification (tap → the dialler opens with the code; the person presses call);
 *  - hands over any SMS that were waiting;
 *  - lets the computer show "phone connected".
 * Android requires an app that works in the background to show a permanent notification.
 * When the computer is not there it asks less and less often, to spare the battery.
 */
class BridgeService : Service() {
    private lateinit var worker: ScheduledExecutorService
    private lateinit var notifications: NotificationManager
    private var failures = 0
    private var lastShownConnected: Boolean? = null
    /** Dial items that currently have a notification. */
    private val shown = mutableSetOf<String>()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        notifications = getSystemService(NotificationManager::class.java)
        createChannels()
        goForeground()
        worker = Executors.newSingleThreadScheduledExecutor()
        worker.execute(::tick)
    }

    /**
     * Android gives a service five seconds to show its notification after EVERY request to
     * start it, also when it is already running; otherwise it stops the whole app.
     */
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        goForeground()
        return START_STICKY
    }

    private fun goForeground() {
        val type =
            if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        ServiceCompat.startForeground(this, STATUS_ID, statusNotification(connected), type)
    }

    override fun onDestroy() {
        worker.shutdownNow()
        connected = false
        waiting = emptyList()
        super.onDestroy()
    }

    private fun tick() {
        val prefs = Prefs(this)
        val pairing = prefs.pairing
        if (pairing == null) {
            stopSelf()
            return
        }
        val items = BridgeClient.pending(pairing)
        if (items == null) {
            failures += 1
        } else {
            failures = 0
            prefs.lastOkAt = System.currentTimeMillis()
            Forwarder.flush(applicationContext)
            showDialItems(items)
        }
        connected = items != null
        waiting = items ?: emptyList()
        if (lastShownConnected != connected) {
            lastShownConnected = connected
            notifications.notify(STATUS_ID, statusNotification(connected))
        }
        // Found: every 3 seconds. Not found: 15 seconds, then once a minute.
        val delay = when {
            failures < 5 -> 3L
            failures < 30 -> 15L
            else -> 60L
        }
        if (!worker.isShutdown) worker.schedule(::tick, delay, TimeUnit.SECONDS)
    }

    private fun showDialItems(items: List<DialItem>) {
        val ids = items.map { it.id }.toSet()
        // Dialled from somewhere else (the browser page), or cancelled on the computer.
        for (gone in shown - ids) notifications.cancel(gone.hashCode())
        shown.retainAll(ids)
        for (item in items) {
            if (!shown.add(item.id)) continue
            val open = PendingIntent.getActivity(
                this,
                item.id.hashCode(),
                DialActivity.intent(this, item),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val text = listOf(item.sub, getString(R.string.dial_tap)).filter { it.isNotBlank() }
                .joinToString(" · ")
            notifications.notify(
                item.id.hashCode(),
                NotificationCompat.Builder(this, CHANNEL_DIAL)
                    .setSmallIcon(R.drawable.ic_stat)
                    .setContentTitle(item.title.ifBlank { getString(R.string.dial_title) })
                    .setContentText(text)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory(NotificationCompat.CATEGORY_REMINDER)
                    .setContentIntent(open)
                    .setAutoCancel(true)
                    .build(),
            )
        }
    }

    private fun statusNotification(connected: Boolean): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_STATUS)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(
                getString(if (connected) R.string.status_connected else R.string.status_unreachable),
            )
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(open)
            .build()
    }

    private fun createChannels() {
        notifications.createNotificationChannel(
            NotificationChannel(
                CHANNEL_STATUS,
                getString(R.string.channel_status),
                NotificationManager.IMPORTANCE_LOW,
            ),
        )
        notifications.createNotificationChannel(
            NotificationChannel(
                CHANNEL_DIAL,
                getString(R.string.channel_dial),
                NotificationManager.IMPORTANCE_HIGH,
            ),
        )
    }

    companion object {
        private const val STATUS_ID = 1
        private const val CHANNEL_STATUS = "status"
        private const val CHANNEL_DIAL = "dial"

        /** What the service last saw; the screen reads these. */
        @Volatile
        var connected: Boolean = false
            private set

        @Volatile
        var waiting: List<DialItem> = emptyList()
            private set

        /** Starts the link if the phone is paired. Safe to call again and again. */
        fun start(context: Context) {
            if (Prefs(context).pairing == null) return
            try {
                ContextCompat.startForegroundService(
                    context,
                    Intent(context, BridgeService::class.java),
                )
            } catch (e: IllegalStateException) {
                // Android refused to start it from the background; opening the app starts it.
            }
        }
    }
}
