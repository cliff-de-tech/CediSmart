package com.cedismart.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat

object WalletNotifications {
    // The existing channel cannot have its importance changed after installation.
    private const val STATUS_CHANNEL = "wallet-sync"
    private const val RESULT_CHANNEL = "wallet-sync-results"
    private const val STATUS_ID = 1201
    private const val RESULT_ID = 1202

    private fun statusChannel(manager: NotificationManager) {
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(
                NotificationChannel(STATUS_CHANNEL, "Wallet sync", NotificationManager.IMPORTANCE_DEFAULT)
            )
        }
    }

    private fun resultChannel(manager: NotificationManager) {
        if (Build.VERSION.SDK_INT < 26 || manager.getNotificationChannel(RESULT_CHANNEL) != null) return
        val legacy = manager.getNotificationChannel(STATUS_CHANNEL)
        // A new category enables heads-up alerts on upgrades without resetting the
        // old category. Seed explicit legacy choices (including disabled or silent).
        val customImportance = legacy != null && (
            legacy.importance != NotificationManager.IMPORTANCE_DEFAULT ||
            (Build.VERSION.SDK_INT >= 29 && legacy.hasUserSetImportance())
        )
        val customSound = legacy != null && (
            legacy.sound == null || (Build.VERSION.SDK_INT >= 30 && legacy.hasUserSetSound())
        )
        val importance = if (customImportance) legacy!!.importance else NotificationManager.IMPORTANCE_HIGH
        val channel = NotificationChannel(RESULT_CHANNEL, "Wallet sync results", importance).apply {
            description = "Alerts when a wallet transaction is successfully synced."
            if (customSound) {
                setSound(legacy!!.sound, legacy.audioAttributes)
            } else {
                setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build())
            }
            if (customImportance || customSound) {
                enableVibration(legacy!!.shouldVibrate())
            } else {
                enableVibration(true)
            }
        }
        manager.createNotificationChannel(channel)
    }

    fun openSettings(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val intent = if (Build.VERSION.SDK_INT >= 26 && manager != null) {
            resultChannel(manager)
            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                .putExtra(Settings.EXTRA_CHANNEL_ID, RESULT_CHANNEL)
        } else {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        }
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    fun post(context: Context, message: String, synced: Boolean) {
        if (Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled()) return
        // Notification permission or system settings must never break wallet syncing.
        try {
            val channel = if (synced) {
                resultChannel(manager)
                RESULT_CHANNEL
            } else {
                statusChannel(manager)
                STATUS_CHANNEL
            }
            val builder = NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.notification_icon)
                .setColor(Color.rgb(13, 99, 27))
                .setContentTitle(if (synced) "CediSmart wallet synced" else "CediSmart wallet sync")
                .setContentText(message)
                .setStyle(NotificationCompat.BigTextStyle().bigText(message))
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setAutoCancel(true)
            context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { launch ->
                builder.setContentIntent(PendingIntent.getActivity(context, 0, launch,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            }
            if (synced) {
                // A completed transaction should alert even when the previous result
                // remains in the shade. The pending notification is separate and quiet.
                builder.setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_VIBRATE)
                    .setOnlyAlertOnce(false)
                manager.cancel(STATUS_ID)
                manager.notify(RESULT_ID, builder.build())
            } else {
                builder.setPriority(NotificationCompat.PRIORITY_LOW)
                    .setSilent(true).setOnlyAlertOnce(true)
                manager.notify(STATUS_ID, builder.build())
            }
        } catch (_: RuntimeException) {
            // The in-app status is still available when Android declines a notification.
        }
    }
}
