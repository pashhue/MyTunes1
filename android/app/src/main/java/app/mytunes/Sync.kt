package app.mytunes

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.provider.MediaStore
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.net.URL
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

private fun JSONArray.strings() = List(length()) { getString(it) }

private fun download(context: Context, url: String, name: String, sha: String): String {
    val resolver = context.contentResolver
    val values = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, name)
        put(MediaStore.MediaColumns.RELATIVE_PATH, "Music/MyTunes")
        put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val uri = resolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values) ?: error("не удалось создать $name")
    try {
        val digest = MessageDigest.getInstance("SHA-256")
        resolver.openOutputStream(uri)!!.use { out ->
            URL(url).openStream().use { input ->
                val buffer = ByteArray(65536)
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    digest.update(buffer, 0, n)
                    out.write(buffer, 0, n)
                }
            }
        }
        check(digest.digest().joinToString("") { "%02x".format(it) } == sha) { "контрольная сумма не совпала: $name" }
        resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
    } catch (e: Exception) {
        resolver.delete(uri, null, null)
        throw e
    }
    return uri.lastPathSegment!!
}

// Уже скачанное пропускается; плейлисты и избранное объединяются, ничего не удаляется.
private fun pull(context: Context, base: String, progress: (String) -> Unit): Int {
    val manifest = JSONObject(URL("$base/manifest").readText())
    require(manifest.getInt("protocol") == 1) { "обновите приложение" }
    val done = context.getSharedPreferences("sync", Context.MODE_PRIVATE)
    val ids = mutableMapOf<String, String>()
    val tracks = manifest.getJSONArray("tracks")
    for (i in 0 until tracks.length()) {
        val t = tracks.getJSONObject(i)
        val id = t.getString("id")
        val sha = t.getString("sha256")
        progress("${i + 1}/${tracks.length()}")
        val known = done.getString(sha, null)?.takeIf { old ->
            val uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, old.toLong())
            context.contentResolver.query(uri, arrayOf("_id"), null, null, null)?.use { it.moveToFirst() } == true
        }
        val local = known ?: download(context, "$base/file/$id", t.getString("file"), sha)
        done.edit().putString(sha, local).apply()
        ids[id] = local
    }
    val prefs = context.getSharedPreferences("mytunes", Context.MODE_PRIVATE)
    val favs = prefs.getStringSet("fav", emptySet())!! + manifest.getJSONArray("favs").strings().mapNotNull { ids[it] }
    val lists = JSONObject(prefs.getString("lists", "{}")!!)
    val incoming = manifest.getJSONArray("playlists")
    for (i in 0 until incoming.length()) {
        val list = incoming.getJSONObject(i)
        val name = list.getString("name")
        val old = lists.optJSONArray(name)?.strings() ?: emptyList()
        lists.put(name, JSONArray((old + list.getJSONArray("ids").strings().mapNotNull { ids[it] }).distinct()))
    }
    prefs.edit().putStringSet("fav", favs).putString("lists", lists.toString()).apply()
    return tracks.length()
}

@Composable
fun SyncDialog(close: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var address by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = { if (!busy) close() },
        title = { Text("Синхронизация с ПК") },
        text = {
            Column {
                OutlinedTextField(address, { address = it }, label = { Text("Адрес с экрана ПК") }, singleLine = true)
                Text(status)
            }
        },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                busy = true
                scope.launch {
                    status = runCatching { withContext(Dispatchers.IO) { pull(context, "http://${address.trim()}") { status = it } } }
                        .fold({ "Готово, треков: $it" }, { "Ошибка: ${it.message}" })
                    busy = false
                }
            }) { Text("Получить") }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = close) { Text("Закрыть") } },
    )
}
