package box.metro.phonepage

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.webkit.WebView
import java.io.ByteArrayOutputStream
import kotlin.coroutines.resume
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.suspendCancellableCoroutine

private const val QUALITY = 70
private const val SAMPLE = 3
private const val SAME = 2
private const val LINE = 3f
private const val BADGE = 18f
private const val BADGE_PAD = 4f
private val COVER = Color.rgb(68, 68, 68)
private val MARK = Color.rgb(230, 0, 122)

internal class PageCamera(private val page: WebView, private val ask: Ask) {
  private val width = page.width
  private val height = page.height
  private val part = Rect(
    (ask.region.x * width).roundToInt().coerceIn(0, width - 1),
    (ask.region.y * height).roundToInt().coerceIn(0, height - 1),
    ((ask.region.x + ask.region.width) * width).roundToInt(),
    ((ask.region.y + ask.region.height) * height).roundToInt(),
  ).apply {
    right = right.coerceIn(left + 1, width)
    bottom = bottom.coerceIn(top + 1, height)
  }
  private val scale = min(1f, ask.maxEdge.toFloat() / max(part.width(), part.height()))

  suspend fun shoot(window: Window?): Bitmap? {
    val picture = Bitmap.createBitmap(max(1, (part.width() * scale).roundToInt()), max(1, (part.height() * scale).roundToInt()), Bitmap.Config.ARGB_8888)
    picture.eraseColor(Color.WHITE)
    if (window != null && page.rootView === window.decorView && inSight(page) && copied(window, picture)) return picture
    if (ask.drawn) return null
    val canvas = Canvas(picture)
    canvas.scale(scale, scale)
    canvas.translate(-(part.left + page.scrollX).toFloat(), -(part.top + page.scrollY).toFloat())
    page.draw(canvas)
    return picture
  }

  private suspend fun copied(window: Window, picture: Bitmap): Boolean {
    val place = IntArray(2)
    page.getLocationInWindow(place)
    val from = Rect(part).apply { offset(place[0], place[1]) }
    return suspendCancellableCoroutine { done ->
      try {
        PixelCopy.request(window, from, picture, { result -> done.resume(result == PixelCopy.SUCCESS) }, Handler(Looper.getMainLooper()))
      } catch (err: IllegalArgumentException) {
        done.resume(false)
      }
    }
  }

  fun develop(picture: Bitmap): Map<String, Any> {
    val blank = blank(picture)
    val canvas = Canvas(picture)
    val cover = Paint().apply { color = COVER }
    for (mask in ask.masks) canvas.drawRect(placed(mask), cover)
    for (mark in ask.marks) label(canvas, placed(mark), mark.ref)
    val bytes = ByteArrayOutputStream()
    picture.compress(Bitmap.CompressFormat.JPEG, QUALITY, bytes)
    val size = mapOf("width" to picture.width, "height" to picture.height, "blank" to blank)
    picture.recycle()
    return size + ("image" to Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP))
  }

  private fun placed(box: Box) = RectF(
    ((box.x * width - part.left) * scale).toFloat(),
    ((box.y * height - part.top) * scale).toFloat(),
    (((box.x + box.width) * width - part.left) * scale).toFloat(),
    (((box.y + box.height) * height - part.top) * scale).toFloat(),
  )

  private fun label(canvas: Canvas, box: RectF, ref: String) {
    val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = MARK
      style = Paint.Style.STROKE
      strokeWidth = LINE
    }
    canvas.drawRect(box, line)
    val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.WHITE
      textSize = BADGE
      isFakeBoldText = true
    }
    val wide = text.measureText(ref) + 2 * BADGE_PAD
    val tall = BADGE + BADGE_PAD
    val left = box.left.coerceIn(0f, max(0f, canvas.width - wide))
    val top = box.top.coerceIn(0f, max(0f, canvas.height - tall))
    canvas.drawRect(left, top, left + wide, top + tall, Paint().apply { color = MARK })
    canvas.drawText(ref, left + BADGE_PAD, top + BADGE, text)
  }
}

private fun blank(picture: Bitmap): Boolean {
  val row = IntArray(picture.width)
  val first = picture.getPixel(0, 0)
  for (y in 0 until picture.height step SAMPLE) {
    picture.getPixels(row, 0, picture.width, 0, y, picture.width, 1)
    for (x in row.indices step SAMPLE) if (differs(row[x], first)) return false
  }
  return true
}

private fun differs(one: Int, two: Int): Boolean =
  abs(Color.red(one) - Color.red(two)) > SAME || abs(Color.green(one) - Color.green(two)) > SAME || abs(Color.blue(one) - Color.blue(two)) > SAME

private fun inSight(page: View): Boolean {
  val seen = Rect()
  if (!page.isShown || !page.getGlobalVisibleRect(seen) || seen.width() != page.width || seen.height() != page.height) return false
  val area = areaOf(page)
  var view = page
  while (true) {
    if (view.alpha < 1f) return false
    val parent = view.parent as? ViewGroup ?: return true
    val at = parent.indexOfChild(view)
    for (i in 0 until parent.childCount) {
      val other = parent.getChildAt(i)
      if ((other.z > view.z || (other.z == view.z && i > at)) && covers(other, area)) return false
    }
    view = parent
  }
}

private fun covers(view: View, area: Rect): Boolean {
  if (view.visibility != View.VISIBLE || view.alpha == 0f || !Rect.intersects(areaOf(view), area)) return false
  return view !is ViewGroup || !view.willNotDraw() || view.background != null || (0 until view.childCount).any { covers(view.getChildAt(it), area) }
}

private fun areaOf(view: View): Rect {
  val place = IntArray(2)
  view.getLocationInWindow(place)
  return Rect(place[0], place[1], place[0] + view.width, place[1] + view.height)
}
