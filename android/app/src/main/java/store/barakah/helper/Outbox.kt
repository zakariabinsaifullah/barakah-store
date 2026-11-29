package store.barakah.helper

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/** One SMS waiting to be handed to the shop computer. */
data class Waiting(val id: Long, val sender: String, val body: String, val at: Long)

/**
 * Messages that could not be sent yet (PC off, phone away from the shop Wi-Fi). They are kept
 * on the phone and sent when the computer answers again. At most [MAX_ROWS] messages and
 * [MAX_AGE_MS] old: a phone that never sees the shop again must not keep them for ever.
 */
class Outbox(context: Context) :
    SQLiteOpenHelper(context.applicationContext, "outbox.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            "CREATE TABLE waiting (id INTEGER PRIMARY KEY AUTOINCREMENT, " +
                "sender TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)",
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    @Synchronized
    fun add(sender: String, body: String, at: Long) {
        val db = writableDatabase
        db.insert(
            "waiting",
            null,
            ContentValues().apply {
                put("sender", sender)
                put("body", body)
                put("at", at)
            },
        )
        trim(db, System.currentTimeMillis())
    }

    private fun trim(db: SQLiteDatabase, now: Long) {
        db.delete("waiting", "at < ?", arrayOf((now - MAX_AGE_MS).toString()))
        db.execSQL(
            "DELETE FROM waiting WHERE id NOT IN " +
                "(SELECT id FROM waiting ORDER BY id DESC LIMIT $MAX_ROWS)",
        )
    }

    /** Oldest first. */
    @Synchronized
    fun next(limit: Int = 50): List<Waiting> {
        val out = mutableListOf<Waiting>()
        readableDatabase.rawQuery(
            "SELECT id, sender, body, at FROM waiting ORDER BY id LIMIT $limit",
            null,
        ).use { c ->
            while (c.moveToNext()) {
                out += Waiting(c.getLong(0), c.getString(1), c.getString(2), c.getLong(3))
            }
        }
        return out
    }

    @Synchronized
    fun remove(id: Long) {
        writableDatabase.delete("waiting", "id = ?", arrayOf(id.toString()))
    }

    @Synchronized
    fun count(): Int =
        readableDatabase.rawQuery("SELECT COUNT(*) FROM waiting", null).use { c ->
            if (c.moveToFirst()) c.getInt(0) else 0
        }

    companion object {
        const val MAX_ROWS = 500
        const val MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000

        @Volatile
        private var instance: Outbox? = null

        fun get(context: Context): Outbox =
            instance ?: synchronized(this) {
                instance ?: Outbox(context).also { instance = it }
            }
    }
}
