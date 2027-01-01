package app.mytunes

import android.content.ContentUris
import android.provider.MediaStore
import android.util.LruCache
import android.util.Size
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private fun vector(path: String, filled: Boolean = true): ImageVector =
    ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
        .addPath(
            pathData = PathParser().parsePathString(path).toNodes(),
            fill = if (filled) SolidColor(Color.Black) else null,
            stroke = if (filled) null else SolidColor(Color.Black),
            strokeLineWidth = 2f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        ).build()

object Icons {
    private const val loop = "M4 12V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 12v3a3 3 0 0 1-3 3H4M7 21l-3-3 3-3"
    private const val heart = "M12 20C6 16 3 12.5 3 9a4.5 4.5 0 0 1 9-1a4.5 4.5 0 0 1 9 1c0 3.5-3 7-9 11z"
    val shuffle = vector("M3 7h4c5 0 5 10 10 10h4M3 17h4c5 0 5-10 10-10h4M18 4l3 3-3 3M18 14l3 3-3 3", false)
    val repeat = vector(loop, false)
    val repeatOne = vector(loop + "M11 10.5l1.5-1V15", false)
    val previous = vector("M5 5h2.5v14H5zM19 5v14L9 12z")
    val next = vector("M16.5 5H19v14h-2.5zM5 5l10 7-10 7z")
    val play = vector("M8 5l11 7-11 7z")
    val pause = vector("M7 5h3.5v14H7zM13.5 5H17v14h-3.5z")
    val liked = vector(heart)
    val like = vector(heart, false)
    val search = vector("M4 10.5a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0M15.5 15.5L20 20", false)
    val more = vector("M12 5h.01M12 12h.01M12 19h.01", false)
    val home = vector("M3 11l9-8 9 8v10h-6v-6H9v6H3z")
    val note = vector("M10 4l10-2v4l-7.5 1.5V17a3.5 3.5 0 1 1-2.5-3.4z")
    val sync = vector("M5 9a7 7 0 0 1 12-2.5L19 8M19 3v5h-5M19 15a7 7 0 0 1-12 2.5L5 16M5 21v-5h5", false)
    val settings = vector("M8.5 12a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2", false)
    val person = vector("M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0M4 21c0-5 4-7 8-7s8 2 8 7z")
    val album = vector("M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0", false)
    val down = vector("M5 9l7 7 7-7", false)
    val list = vector("M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1", false)
}

@Composable
fun Act(icon: ImageVector, label: String, tint: Color, size: Dp = 24.dp, box: Dp = 40.dp, onClick: () -> Unit) {
    IconButton(onClick, Modifier.size(box)) { Icon(icon, label, Modifier.size(size), tint) }
}

private val covers = LruCache<String, ImageBitmap>(120)

// Обложка из медиатеки телефона; если её нет, остаётся значок ноты.
@Composable
fun Cover(id: String?, modifier: Modifier) {
    val context = LocalContext.current
    val image by produceState<ImageBitmap?>(null, id) {
        value = id?.let {
            withContext(Dispatchers.IO) {
                covers.get(it) ?: runCatching {
                    val uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, it.toLong())
                    context.contentResolver.loadThumbnail(uri, Size(384, 384), null).asImageBitmap()
                }.getOrNull()?.also { bitmap -> covers.put(it, bitmap) }
            }
        }
    }
    Box(modifier.clip(RoundedCornerShape(12.dp)).background(Color(0xFF1A202B)), contentAlignment = Alignment.Center) {
        val bitmap = image
        if (bitmap != null) Image(bitmap, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else Icon(Icons.note, null, tint = Color(0xFF5B6576))
    }
}

@Composable
fun SeekBar(fraction: Float, accent: Color, seek: (Float) -> Unit) {
    val latest by rememberUpdatedState(seek)
    Canvas(
        Modifier.fillMaxWidth().height(24.dp)
            .pointerInput(Unit) { detectTapGestures { latest((it.x / size.width).coerceIn(0f, 1f)) } }
            .pointerInput(Unit) { detectHorizontalDragGestures { change, _ -> latest((change.position.x / size.width).coerceIn(0f, 1f)) } },
    ) {
        val x = size.width * fraction
        drawLine(Color(0x40FFFFFF), Offset(0f, center.y), Offset(size.width, center.y), 4.dp.toPx(), StrokeCap.Round)
        drawLine(accent, Offset(0f, center.y), Offset(x, center.y), 4.dp.toPx(), StrokeCap.Round)
        drawCircle(accent, 7.dp.toPx(), Offset(x, center.y))
    }
}

@Composable
fun Setting(title: String, value: String = "", checked: Boolean? = null, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title)
            if (value.isNotEmpty()) Text(value, color = Color(0xFF9AA4B5), fontSize = 13.sp)
        }
        if (checked != null) Switch(checked, { onClick() })
    }
}
