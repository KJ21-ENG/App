package com.expensify.chat

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import androidx.core.graphics.PathParser
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/**
 * Rasterizes Android bottom-tab SVG glyphs directly with Android's native Canvas + PathParser and
 * caches the resulting PNGs to cacheDir, avoiding loading 14.3 MB librnskia.so on cold start.
 */
class TabIconRasterizerModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
    companion object {
        private const val CACHE_DIR_NAME = "expensify_tab_icons_v1"
        private val parsedPathCache = ConcurrentHashMap<String, Path>()
        private val compactDecimalRegex = Regex("(\\.\\d+)(?=\\.)")
    }

    override fun getName(): String = "TabIconRasterizer"

    private fun parseCssColor(raw: String): Int {
        val trimmed = raw.trim()
        if (trimmed.startsWith("#")) {
            val hex = trimmed.substring(1)
            return when (hex.length) {
                3 -> {
                    val r = "${hex[0]}${hex[0]}".toInt(16)
                    val g = "${hex[1]}${hex[1]}".toInt(16)
                    val b = "${hex[2]}${hex[2]}".toInt(16)
                    Color.rgb(r, g, b)
                }
                6 -> Color.parseColor(trimmed)
                8 -> {
                    // CSS #RRGGBBAA -> Android #AARRGGBB
                    val rrggbb = hex.substring(0, 6)
                    val aa = hex.substring(6, 8)
                    Color.parseColor("#$aa$rrggbb")
                }
                else -> Color.parseColor(trimmed)
            }
        }
        if (trimmed.startsWith("rgba(") && trimmed.endsWith(")")) {
            val parts = trimmed.substring(5, trimmed.length - 1).split(",")
            if (parts.size == 4) {
                val r = parts[0].trim().toInt().coerceIn(0, 255)
                val g = parts[1].trim().toInt().coerceIn(0, 255)
                val b = parts[2].trim().toInt().coerceIn(0, 255)
                val a = (parts[3].trim().toFloat().coerceIn(0f, 1f) * 255f).toInt()
                return Color.argb(a, r, g, b)
            }
        }
        if (trimmed.startsWith("rgb(") && trimmed.endsWith(")")) {
            val parts = trimmed.substring(4, trimmed.length - 1).split(",")
            if (parts.size == 3) {
                val r = parts[0].trim().toInt().coerceIn(0, 255)
                val g = parts[1].trim().toInt().coerceIn(0, 255)
                val b = parts[2].trim().toInt().coerceIn(0, 255)
                return Color.rgb(r, g, b)
            }
        }
        return Color.parseColor(trimmed)
    }

    private fun parseSvgPath(d: String): Path {
        return parsedPathCache.getOrPut(d) {
            val normalized = compactDecimalRegex.replace(d, "$1 ")
            PathParser.createPathFromPathData(normalized) ?: Path()
        }
    }

    private fun sha256Short(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        val sb = StringBuilder(32)
        for (i in 0 until 16) {
            sb.append(String.format("%02x", digest[i]))
        }
        return sb.toString()
    }

    private fun drawSvgPaths(
        canvas: Canvas,
        paths: ReadableArray,
        viewBoxSize: Float,
        left: Float,
        top: Float,
        size: Float,
        colorInt: Int,
        cutoutPx: Float,
    ) {
        val viewBoxScale = size / viewBoxSize
        canvas.save()
        canvas.translate(left, top)
        canvas.scale(viewBoxScale, viewBoxScale)

        if (cutoutPx > 0f) {
            val clearPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR)
                style = Paint.Style.STROKE
                strokeJoin = Paint.Join.ROUND
                strokeWidth = (2f * cutoutPx) / viewBoxScale
            }
            for (i in 0 until paths.size()) {
                val item = paths.getMap(i) ?: continue
                val d = item.getString("d") ?: continue
                val path = Path(parseSvgPath(d))
                if (item.hasKey("isEvenOdd") && item.getBoolean("isEvenOdd")) {
                    path.fillType = Path.FillType.EVEN_ODD
                }
                canvas.drawPath(path, clearPaint)
            }
        }

        val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.FILL
            color = colorInt
        }
        for (i in 0 until paths.size()) {
            val item = paths.getMap(i) ?: continue
            val d = item.getString("d") ?: continue
            val path = Path(parseSvgPath(d))
            if (item.hasKey("isEvenOdd") && item.getBoolean("isEvenOdd")) {
                path.fillType = Path.FillType.EVEN_ODD
            }
            canvas.drawPath(path, fillPaint)
        }
        canvas.restore()
    }

    @ReactMethod(isBlockingSynchronousMethod = true)
    fun rasterizeTabIcon(options: ReadableMap): String? {
        val cacheKey = options.getString("cacheKey") ?: return null
        val canvasWidth = options.getInt("canvasWidth")
        val canvasHeight = options.getInt("canvasHeight")
        val glyphPaths = options.getArray("glyphPaths") ?: return null
        val glyphViewBoxSize = options.getDouble("glyphViewBoxSize")
        val contentLeft = options.getDouble("contentLeft")
        val contentTop = options.getDouble("contentTop")
        val contentSize = options.getDouble("contentSize")
        val glyphColor = options.getString("color") ?: return null
        val dotColor = if (options.hasKey("dotColor") && !options.isNull("dotColor")) options.getString("dotColor") else null
        val dotCenterX = if (options.hasKey("dotCenterX")) options.getDouble("dotCenterX") else 0.0
        val dotCenterY = if (options.hasKey("dotCenterY")) options.getDouble("dotCenterY") else 0.0
        val dotRadius = if (options.hasKey("dotRadius")) options.getDouble("dotRadius") else 0.0
        val dotCutoutRadius = if (options.hasKey("dotCutoutRadius")) options.getDouble("dotCutoutRadius") else 0.0
        val accessoryPaths = if (options.hasKey("accessoryPaths") && !options.isNull("accessoryPaths")) options.getArray("accessoryPaths") else null
        val accessoryViewBoxSize = if (options.hasKey("accessoryViewBoxSize")) options.getDouble("accessoryViewBoxSize") else 0.0
        val accessoryLeft = if (options.hasKey("accessoryLeft")) options.getDouble("accessoryLeft") else 0.0
        val accessoryTop = if (options.hasKey("accessoryTop")) options.getDouble("accessoryTop") else 0.0
        val accessorySize = if (options.hasKey("accessorySize")) options.getDouble("accessorySize") else 0.0
        val accessoryColor = if (options.hasKey("accessoryColor") && !options.isNull("accessoryColor")) options.getString("accessoryColor") else null
        val accessoryCutoutPx = if (options.hasKey("accessoryCutoutPx")) options.getDouble("accessoryCutoutPx") else 0.0

        if (canvasWidth <= 0 || canvasHeight <= 0) {
            return null
        }

        return try {
            val cacheDir = File(reactApplicationContext.cacheDir, CACHE_DIR_NAME)
            if (!cacheDir.exists()) {
                cacheDir.mkdirs()
            }
            val file = File(cacheDir, "${sha256Short(cacheKey)}.png")
            if (file.exists() && file.length() > 0L) {
                return "file://${file.absolutePath}"
            }

            val bitmap = Bitmap.createBitmap(canvasWidth, canvasHeight, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)

            drawSvgPaths(
                canvas = canvas,
                paths = glyphPaths,
                viewBoxSize = glyphViewBoxSize.toFloat(),
                left = contentLeft.toFloat(),
                top = contentTop.toFloat(),
                size = contentSize.toFloat(),
                colorInt = parseCssColor(glyphColor),
                cutoutPx = 0f,
            )

            if (accessoryPaths != null && accessoryColor != null && accessoryViewBoxSize > 0.0 && accessorySize > 0.0) {
                drawSvgPaths(
                    canvas = canvas,
                    paths = accessoryPaths,
                    viewBoxSize = accessoryViewBoxSize.toFloat(),
                    left = accessoryLeft.toFloat(),
                    top = accessoryTop.toFloat(),
                    size = accessorySize.toFloat(),
                    colorInt = parseCssColor(accessoryColor),
                    cutoutPx = accessoryCutoutPx.toFloat(),
                )
            }

            if (!dotColor.isNullOrEmpty() && dotRadius > 0.0) {
                val clearPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR)
                    style = Paint.Style.FILL
                }
                canvas.drawCircle(dotCenterX.toFloat(), dotCenterY.toFloat(), dotCutoutRadius.toFloat(), clearPaint)

                val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.FILL
                    this.color = parseCssColor(dotColor)
                }
                canvas.drawCircle(dotCenterX.toFloat(), dotCenterY.toFloat(), dotRadius.toFloat(), dotPaint)
            }

            val tmpFile = File(cacheDir, "${file.name}.tmp")
            FileOutputStream(tmpFile).use { out ->
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
            }
            bitmap.recycle()
            if (!tmpFile.renameTo(file)) {
                tmpFile.copyTo(file, overwrite = true)
                tmpFile.delete()
            }
            "file://${file.absolutePath}"
        } catch (e: Throwable) {
            android.util.Log.w("TabIconRasterizer", "Failed to rasterize tab icon: ${e.message}")
            null
        }
    }
}
