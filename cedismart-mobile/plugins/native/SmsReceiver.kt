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
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build())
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
        val queue = SyncStorage.prefs(context).getString("queue", null)
        if (queue == null) {
            report(context, "Open Accounts to configure wallet sync.")
            return
        }
        val pending = goAsync()
        executor.execute {
            try {
                val payload = JSONObject().put("sender", sender).put("message_body", body).toString()
                val work = OneTimeWorkRequestBuilder<SmsWorker>()
                    .setInputData(workDataOf("queue" to queue, "payload" to SyncStorage.seal(payload)))
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                    .build()
                // Preserve receipt order, including across offline periods and cold starts.
                WorkManager.getInstance(context).enqueueUniqueWork(
                    queue, ExistingWorkPolicy.APPEND_OR_REPLACE, work
                ).result.get(7, TimeUnit.SECONDS)
            } catch (_: Exception) {
                report(context, "Could not queue a wallet alert. Check your transactions.")
            } finally {
                pending.finish()
            }
        }
    }
}

class SmsWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val prefs = SyncStorage.prefs(applicationContext)
        val queue = inputData.getString("queue") ?: return Result.success()
        val config = prefs.all
        if (config["queue"] != queue || applicationContext.checkSelfPermission(
                Manifest.permission.RECEIVE_SMS) != PackageManager.PERMISSION_GRANTED) return Result.success()

        val status = try {
            val api = config["api_url"] as String
            val token = SyncStorage.open(config["credential"] as String)
            val payload = SyncStorage.open(requireNotNull(inputData.getString("payload")))
            val connection = URL("$api/transactions/sms-webhook").openConnection() as HttpURLConnection
            try {
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 15000
                connection.readTimeout = 60000
                connection.requestMethod = "POST"
                connection.setRequestProperty("Authorization", "Bearer $token")
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.doOutput = true
                connection.outputStream.use { it.write(payload.toByteArray()) }
                connection.responseCode
            } finally {
                connection.disconnect()
            }
        } catch (_: java.io.IOException) {
            503
        } catch (_: Exception) {
            401
        }

        if (prefs.getString("queue", null) != queue) return Result.success()
        if ((status >= 500 || status == 429) && runAttemptCount < 5) return Result.retry()
        report(applicationContext, when (status) {
            201 -> "Wallet transaction synced."
            409 -> "Wallet transaction already recorded."
            401 -> "Session expired. Sign in and check for missing transactions."
            403 -> "Wallet sync requires Pro or an active trial."
            404 -> "Link one matching wallet for this network in Accounts."
            422 -> "Unrecognized wallet alert. Check your transactions."
            else -> "Sync failed ($status). Check your transactions."
        })
        // A rejected SMS must not cancel later items in the same work chain.
        return Result.success()
    }
}
