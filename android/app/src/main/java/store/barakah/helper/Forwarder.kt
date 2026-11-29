package store.barakah.helper

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** Sends the waiting messages to the shop computer, and arranges for Android to try again. */
object Forwarder {
    /**
     * Sends what is waiting, oldest first, and stops at the first one the computer does not
     * take (it is off, or the phone is elsewhere). Returns true when nothing is left.
     * Blocks: never call it on the main thread.
     */
    @Synchronized
    fun flush(context: Context): Boolean {
        val prefs = Prefs(context)
        val pairing = prefs.pairing ?: return false
        val outbox = Outbox.get(context)
        while (true) {
            val batch = outbox.next()
            if (batch.isEmpty()) return true
            for (sms in batch) {
                if (!BridgeClient.sendSms(pairing, sms.sender, sms.body, sms.at)) return false
                outbox.remove(sms.id)
                prefs.noteSent(System.currentTimeMillis())
            }
        }
    }

    /** Try soon, and keep trying (with growing pauses) while the phone has a network. */
    fun schedule(context: Context) {
        val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
        val work = WorkManager.getInstance(context)
        work.enqueueUniqueWork(
            "flush",
            ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<FlushWorker>()
                .setConstraints(online)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build(),
        )
        // A safety net: even if the retries above have run out, look again every 15 minutes.
        work.enqueueUniquePeriodicWork(
            "flush-regular",
            ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<FlushWorker>(15, TimeUnit.MINUTES)
                .setConstraints(online)
                .build(),
        )
    }
}

class FlushWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result =
        if (Forwarder.flush(applicationContext)) Result.success() else Result.retry()
}
