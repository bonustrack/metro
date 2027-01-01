package box.metro.phonepage

import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.webkit.WebView
import kotlin.math.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

private const val TAP_MS = 60L
private const val FRAME_MS = 16L

internal suspend fun touch(page: WebView, path: List<Point>, holdMs: Long): Boolean {
  val start = path.firstOrNull() ?: return false
  if (!page.isAttachedToWindow || page.width == 0 || page.height == 0) return false
  val since = SystemClock.uptimeMillis()
  val finger = arrayOf(MotionEvent.PointerProperties().apply {
    id = 0
    toolType = MotionEvent.TOOL_TYPE_FINGER
  })
  fun send(action: Int, at: Point): Boolean {
    val spot = MotionEvent.PointerCoords().apply {
      x = (at.x * page.width).toFloat()
      y = (at.y * page.height).toFloat()
      pressure = 1f
      size = 1f
    }
    val event = MotionEvent.obtain(since, SystemClock.uptimeMillis(), action, 1, finger, arrayOf(spot), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0)
    return try {
      page.dispatchTouchEvent(event)
    } finally {
      event.recycle()
    }
  }
  if (!send(MotionEvent.ACTION_DOWN, start)) return false
  var at = start
  try {
    delay(max(holdMs, TAP_MS))
    for (next in path.drop(1)) {
      at = next
      send(MotionEvent.ACTION_MOVE, at)
      delay(FRAME_MS)
    }
  } catch (err: CancellationException) {
    send(MotionEvent.ACTION_CANCEL, at)
    throw err
  }
  send(MotionEvent.ACTION_UP, at)
  return true
}
