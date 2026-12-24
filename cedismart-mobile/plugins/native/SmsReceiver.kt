package com.cedismart.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Telephony
import androidx.core.app.NotificationCompat
import androidx.work.*
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONObject

private fun report(context: Context, message: String) {
    // The marker changes even for two consecutive successful transactions.
    SyncStorage.prefs(context).edit().putString("status", message)
        .putLong("statusTime", System.currentTimeMillis()).apply()
    if (Build.VERSION.SDK_INT >= 33 &&
        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    val manager = context.getSystemService(NotificationManager::class.java)
    val channel = "wallet-sync"
    if (Build.VERSION.SDK_INT >= 26) {
        manager.createNotificationChannel(NotificationChannel(channel, "Wallet sync", NotificationManager.IMPORTANCE_DEFAULT))
    }
    manager.notify(1201, NotificationCompat.Builder(context, channel)
        .setSmallIcon(android.R.drawable.stat_notify_sync).setContentTitle("CediSmart wallet sync")
        .setContentText(message).setStyle(NotificationCompat.BigTextStyle().bigText(message))
        .setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build())
}

class SmsReceiver : BroadcastReceiver() {
    companion object {
        private val executor = Executors.newSingleThreadExecutor()
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent)
        val sender = parts.firstOrNull()?.originatingAddress ?: return
        if (parts.any { it.originatingAddress != sender || it.messageBody == null }) return
        val body = parts.joinToString("") { it.messageBody }
        if (!WalletMessage.accepts(sender, body)) return
        val config = SyncStorage.prefs(context).all
        val queue = config["queue"] as? String
        val owner = config["user"] as? String
        val received = System.currentTimeMillis()
        if (queue == null || owner == null) {
            report(context, "Open Accounts to configure wallet sync.")
            return
        }
        val pending = goAsync()
        executor.execute {
            try {
                val payload = JSONObject().put("sender", sender).put("message_body", body)
                    .put("received_at", received).toString()
                val key = "$received-${UUID.randomUUID()}"
                // Commit before relying on connectivity or starting work. Only ciphertext is persisted.
                check(WalletQueue.store(context, owner).edit().putString(key, SyncStorage.seal(payload)).commit())
                if (SyncStorage.prefs(context).getString("queue", null) == queue) {
                    report(context, "Wallet alert saved on this phone. Sync pending.")
                    WalletQueue.schedule(context, queue).result.get(7, TimeUnit.SECONDS)
                }
            } catch (_: Exception) {
                report(context, "Could not queue a wallet alert. Check your transactions.")
            } finally {
                pending.finish()
            }
        }
    }
}

object WalletQueue {
    fun store(context: Context, owner: String) =
        context.getSharedPreferences("wallet_pending_v1_$owner", Context.MODE_PRIVATE)

    fun schedule(context: Context, queue: String, reconnect: Boolean = false): Operation {
        val work = OneTimeWorkRequestBuilder<SmsWorker>()
            .setInputData(workDataOf("queue" to queue))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 20, TimeUnit.SECONDS)
            .build()
        // A restored session can wake a queue in backoff. The worker serialises both paths.
        return WorkManager.getInstance(context).enqueueUniqueWork(
            if (reconnect) "$queue-wake" else queue,
            if (reconnect) ExistingWorkPolicy.KEEP else ExistingWorkPolicy.APPEND_OR_REPLACE, work
        )
    }
}

class SmsWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result = synchronized(WalletQueue) { drain() }

    private fun drain(): Result {
        val context = applicationContext
        val prefs = SyncStorage.prefs(context)
        val queue = inputData.getString("queue") ?: return Result.success()
        val config = prefs.all
        if (config["queue"] != queue) return Result.success()
        val owner = config["user"] as? String ?: return Result.success()
        val pending = WalletQueue.store(context, owner)
        // Older installed builds put one sealed confirmation directly in WorkManager.
        val legacy = inputData.getString("payload")
        val entries = if (legacy != null) mapOf("" to legacy) else pending.all.toSortedMap()
        var blocked = false
        for ((key, value) in entries) {
            if (isStopped || prefs.getString("queue", null) != queue ||
                context.checkSelfPermission(Manifest.permission.RECEIVE_SMS) != PackageManager.PERMISSION_GRANTED)
                return Result.success()
            val status = try {
                val token = SyncStorage.open(config["credential"] as String)
                send(config["api_url"] as String, token, SyncStorage.open(value as String))
            } catch (_: java.io.IOException) {
                0 // Distinct from an HTTP 503 returned by the service.
            } catch (_: Exception) {
                report(context, "Cannot unlock saved alerts. Check wallet sync in Accounts.")
                return Result.retry()
            }
            if (prefs.getString("queue", null) != queue) return Result.success()
            if (WalletMessage.retryable(status)) {
                if (runAttemptCount == 0 || status == 401) report(context, when (status) {
                    0 -> "Saved offline. Wallet sync will retry automatically."
                    401 -> "Wallet alert saved. Open CediSmart to renew your session."
                    403 -> "Wallet alert saved. Check your Pro or trial access."
                    else -> "Service unavailable ($status). Wallet alert saved for retry."
                })
                return Result.retry()
            }
            if (status == 404) {
                // Don't block another provider if one wallet needs relinking.
                blocked = true
                continue
            }
            if (legacy == null && !pending.edit().remove(key).commit()) return Result.retry()
            report(context, when (status) {
                in 200..299 -> "Wallet transaction synced."
                409 -> "Wallet transaction already recorded."
                422 -> "Unrecognized wallet alert. Review the SMS in your inbox."
                else -> "Wallet alert rejected ($status). Review the SMS in your inbox."
            })
        }
        if (blocked) {
            report(context, "Wallet alert saved. Link one matching wallet in Accounts.")
            return Result.retry()
        }
        return Result.success()
    }

    private fun send(api: String, token: String, payload: String): Int {
        val connection = URL("$api/transactions/sms-webhook").openConnection() as HttpURLConnection
        return try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 20000
            connection.readTimeout = 75000
            connection.requestMethod = "POST"
            connection.setRequestProperty("Authorization", "Bearer $token")
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            connection.doOutput = true
            connection.outputStream.use { it.write(payload.toByteArray()) }
            connection.responseCode
        } finally {
            connection.disconnect()
        }
    }
}
