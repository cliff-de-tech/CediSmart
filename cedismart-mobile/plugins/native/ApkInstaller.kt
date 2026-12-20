package com.cedismart.app

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.*
import java.io.File
import java.security.MessageDigest
import kotlin.concurrent.thread

// Included only in EAS preview APKs. Android always has the final install decision.
class ApkInstaller(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "ApkInstaller"
    @Suppress("DEPRECATION")
    override fun getConstants(): MutableMap<String, Any> = mutableMapOf(
        "versionCode" to context.packageManager.getPackageInfo(context.packageName, 0).versionCode
    )

    @ReactMethod
    fun requestInstallPermission(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
                context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                promise.resolve(false)
            } else promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("INSTALL_PERMISSION", "Could not open install settings.", e)
        }
    }

    @Suppress("DEPRECATION")
    @ReactMethod
    fun install(version: Int, expectedDigest: String, promise: Promise) {
        thread {
            val apk = File(context.cacheDir, "cedismart-update.apk")
            try {
                val hash = MessageDigest.getInstance("SHA-256")
                apk.inputStream().buffered().use { stream ->
                    val buffer = ByteArray(65536)
                    while (true) {
                        val count = stream.read(buffer)
                        if (count < 0) break
                        hash.update(buffer, 0, count)
                    }
                }
                require(hash.digest().joinToString("") { "%02x".format(it) } == expectedDigest)
                val pm = context.packageManager
                val current = pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES)
                val next = requireNotNull(pm.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNATURES))
                require(next.packageName == context.packageName && next.versionCode == version &&
                    version > current.versionCode && !current.signatures.isNullOrEmpty() &&
                    current.signatures.contentEquals(next.signatures))

                val uri = FileProvider.getUriForFile(context, context.packageName + ".FileSystemFileProvider", apk)
                context.startActivity(Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
                promise.resolve(true)
            } catch (e: Exception) {
                apk.delete()
                promise.reject("APK_INSTALL", "Could not verify or open the Android update.", e)
            }
        }
    }
}
