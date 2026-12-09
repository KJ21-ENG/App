package com.expensify.chat

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import com.facebook.hermes.instrumentation.HermesSamplingProfiler
import java.io.File

/**
 * Records Hermes call stacks for one operator-selected tap and saves them with the device clock readings.
 * The two files let the operator identify which calls preceded a visible change in the screen recording.
 */
internal class QaJsSampler(private val context: Context) {
    private companion object {
        const val TAG = "L4QaJsSampler"
        const val DIRECTORY = "l4-qa-js-sampler-6a09"
        const val CAPTURE_MS = 1500L
    }

    private val handler = Handler(Looper.getMainLooper())
    private val directory by lazy { context.getExternalFilesDir(null)?.resolve(DIRECTORY) }
    private var pendingStop: Runnable? = null

    fun observe(event: MotionEvent) {
        // The standalone QA release starts one capture at a time on finger lift, when the app handles the press.
        if (BuildConfig.FLAVOR != "development" || BuildConfig.DEBUG || event.actionMasked != MotionEvent.ACTION_UP || pendingStop != null) {
            return
        }

        try {
            val dir = directory ?: return
            // The operator creates an empty marker for the next tap. Its contents are never interpreted.
            val arm = File(dir, "arm")
            if (!arm.isFile) {
                return
            }
            val wasEmpty = arm.length() == 0L
            if (!arm.delete() || !wasEmpty) {
                Log.w(TAG, "status=arm_rejected")
                return
            }
            val staged = File(dir, "capture.cpuprofile.tmp")
            val profile = File(dir, "capture.cpuprofile")
            val anchors = File(dir, "capture.anchors")
            // The operator collects and removes each trace before arming the next one.
            if (profile.exists() || anchors.exists() || staged.exists()) {
                Log.w(TAG, "status=previous_capture_present")
                return
            }

            val up = event.eventTime
            HermesSamplingProfiler.enable()
            val start = System.nanoTime()
            val id = SystemClock.elapsedRealtimeNanos()
            val stop = Runnable {
                try {
                    HermesSamplingProfiler.disable()
                    val end = System.nanoTime()
                    val elapsedEnd = SystemClock.elapsedRealtimeNanos()
                    HermesSamplingProfiler.dumpSampledTraceToFile(staged.absolutePath)
                    check(staged.length() > 0)
                    anchors.writeText("id=$id\nup_uptime_ms=$up\nstart_nano=$start\nstart_elapsed_ns=$id\nstop_nano=$end\nstop_elapsed_ns=$elapsedEnd\n")
                    // The completed trace is the receipt that both files are ready to collect.
                    check(staged.renameTo(profile))
                    Log.i(TAG, "status=published id=$id bytes=${profile.length()}")
                } catch (failure: Throwable) {
                    Log.e(TAG, "status=finish_failed id=$id error=${failure.javaClass.simpleName}")
                    abortSampling()
                } finally {
                    pendingStop = null
                }
            }
            pendingStop = stop
            // Wait until the first destination frame is past before writing the trace on the UI thread.
            check(handler.postDelayed(stop, CAPTURE_MS))
            Log.i(TAG, "status=started id=$id up_uptime_ms=$up start_nano=$start")
        } catch (failure: Throwable) {
            Log.e(TAG, "status=start_failed error=${failure.javaClass.simpleName}")
            pendingStop = null
            abortSampling()
        }
    }

    fun close() {
        val stop = pendingStop ?: return
        handler.removeCallbacks(stop)
        pendingStop = null
        abortSampling()
        Log.i(TAG, "status=aborted_teardown")
    }

    private fun abortSampling() {
        try {
            HermesSamplingProfiler.disable()
        } catch (failure: Throwable) {
            Log.w(TAG, "status=disable_failed error=${failure.javaClass.simpleName}")
        }
    }
}
