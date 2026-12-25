package com.cedismart.app

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class MomoSyncPackage : ReactPackage {
    @Suppress("OVERRIDE_DEPRECATION")
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(MomoSyncModule(reactContext) /* preview modules */)
    override fun createViewManagers(reactContext: ReactApplicationContext) = emptyList<ViewManager<*, *>>()
}

// WorkManager's database and the receiver preferences must not contain plaintext
// wallet messages or bearer tokens. The key stays in Android Keystore.
object SyncStorage {
    private const val ALIAS = "cedismart.sms.v1"
    fun prefs(context: Context) = context.getSharedPreferences("momo_sync_prefs", Context.MODE_PRIVATE)
    private val key: SecretKey by lazy {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        store.getKey(ALIAS, null) as? SecretKey ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }
    fun seal(text: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        return Base64.encodeToString(cipher.iv + cipher.doFinal(text.toByteArray()), Base64.NO_WRAP)
    }
    fun open(value: String): String {
        val bytes = Base64.decode(value, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
        return String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8)
    }
}

class MomoSyncModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context), SharedPreferences.OnSharedPreferenceChangeListener {
    private val prefs = SyncStorage.prefs(context)
    override fun getName() = "MomoSyncModule"

    override fun initialize() {
        super.initialize()
        prefs.registerOnSharedPreferenceChangeListener(this)
    }

    override fun invalidate() {
        prefs.unregisterOnSharedPreferenceChangeListener(this)
        super.invalidate()
    }

    override fun onSharedPreferenceChanged(prefs: SharedPreferences, key: String?) {
        if (key == "statusTime" && context.hasActiveReactInstance()) {
            context.emitDeviceEvent("WalletSyncStatus", prefs.getString("status", null))
        }
    }

    @ReactMethod
    fun configure(token: String, user: String, api: String, promise: Promise) {
        try {
            require(api.startsWith("https://"))
            val encrypted = SyncStorage.seal(token)
            val edit = prefs.edit().remove("access_token").remove("linked_phone")
            if (prefs.getString("user", null) != user) {
                edit.clear().putString("queue", UUID.randomUUID().toString())
            }
            edit.putString("user", user).putString("credential", encrypted)
                .putString("api_url", api.trimEnd('/')).apply()
            if (WalletQueue.store(context, user).all.isNotEmpty()) {
                prefs.getString("queue", null)?.let { WalletQueue.schedule(context, it, true) }
            }
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("SMS_CONFIG", "Could not secure wallet sync.", e)
        }
    }

    @ReactMethod
    fun pendingWalletAlerts(owner: String, promise: Promise) {
        val list = Arguments.createArray()
        if (prefs.getString("user", null) == owner) {
            for ((key, sealed) in WalletQueue.store(context, owner).all.toSortedMap()) {
                val entry = Arguments.createMap()
                entry.putString("id", key)
                try {
                    val data = org.json.JSONObject(SyncStorage.open(sealed as String))
                    entry.putString("provider", data.getString("sender"))
                    entry.putDouble("received", data.getLong("received_at").toDouble())
                } catch (_: Exception) {
                    entry.putString("provider", "Wallet")
                }
                list.pushMap(entry)
            }
        }
        promise.resolve(list)
    }

    @ReactMethod
    fun openWalletNotificationSettings(promise: Promise) {
        try {
            WalletNotifications.openSettings(context)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("NOTIFICATION_SETTINGS", "Could not open Android notification settings.", e)
        }
    }

    @ReactMethod
    fun getStatus(promise: Promise) = promise.resolve(prefs.getString("status", null))

    @ReactMethod
    fun clearConfig() = prefs.edit().clear().apply()
}
