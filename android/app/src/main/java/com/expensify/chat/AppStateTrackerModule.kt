package com.expensify.chat

import android.content.Context
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

import com.expensify.chat.MainActivity

/**
 * Checks whether the app was relaunched from the app icon in app drawer, not from recent apps.
 */
class AppStateTrackerModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(
    reactContext
) {
    companion object {
        private val mapboxInitialized = AtomicBoolean(false)
        private val fullyDrawnReported = AtomicBoolean(false)
    }

    override fun getName(): String = "AppStateTracker"

    @ReactMethod
    fun getWasAppRelaunchedFromIcon(promise: Promise) {
        val activity = reactApplicationContext.getCurrentActivity()
        if (activity is MainActivity) {
            promise.resolve(activity.wasAppRelaunchedFromIcon)
            activity.wasAppRelaunchedFromIcon = false
        } else {
            promise.resolve(false)
        }
    }

    /**
     * Tells Android that NewDot finished its first screen, which records time to full display for this launch.
     */
    @ReactMethod
    fun reportFullyDrawn() {
        if (!fullyDrawnReported.compareAndSet(false, true)) {
            return
        }
        UiThreadUtil.runOnUiThread {
            reactApplicationContext.getCurrentActivity()?.reportFullyDrawn()
        }
    }

    /**
     * Starts deferred native SDKs (Sentry, Airship/WorkManager, EmojiCompat, NitroAutoPrefetch)
     * once the first screen has been drawn.
     */
    @ReactMethod
    fun initPostSplashNativeServices() {
        val app = reactApplicationContext.applicationContext as? MainApplication
        app?.initPostSplashNativeServices()
    }

    /**
     * Lazily initializes Mapbox Maps & Common SDKs on demand (removed from eager androidx.startup
     * so 19 MB of Mapbox native libraries and 729 static constructors do not block cold start).
     */
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun ensureMapboxInitialized(): Boolean {
        if (mapboxInitialized.get()) {
            return true
        }
        val appContext = reactApplicationContext.applicationContext
        val initBlock = {
            if (mapboxInitialized.compareAndSet(false, true)) {
                try {
                    val appInitializerClass = Class.forName("androidx.startup.AppInitializer")
                    val getInstance = appInitializerClass.getMethod("getInstance", Context::class.java)
                    val initializer = getInstance.invoke(null, appContext)
                    val initComponent = appInitializerClass.getMethod("initializeComponent", Class::class.java)
                    val mapboxInitClass = Class.forName("com.mapbox.maps.loader.MapboxMapsInitializer")
                    initComponent.invoke(initializer, mapboxInitClass)
                } catch (e: Throwable) {
                    mapboxInitialized.set(false)
                    android.util.Log.w("AppStateTracker", "Lazy Mapbox init failed: ${e.message}")
                }
            }
        }
        if (UiThreadUtil.isOnUiThread()) {
            initBlock()
        } else {
            val latch = CountDownLatch(1)
            UiThreadUtil.runOnUiThread {
                try {
                    initBlock()
                } finally {
                    latch.countDown()
                }
            }
            try {
                latch.await(5, TimeUnit.SECONDS)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
            }
        }
        return mapboxInitialized.get()
    }
}
