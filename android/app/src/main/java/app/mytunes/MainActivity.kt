package app.mytunes

import android.Manifest
import android.view.WindowManager
import android.content.ComponentName
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.sp
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import kotlin.concurrent.thread
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

private data class Now(val id: String? = null, val title: String = "", val artist: String = "", val album: String = "", val playing: Boolean = false, val shuffle: Boolean = false, val repeat: Int = 0, val position: Long = 0, val duration: Long = 1)
private data class Song(val id: String, val title: String, val artist: String, val album: String, val genre: String, val year: Int, val added: Long, val duration: Long)

// фон, карточки, текст, акцент
private val themes = listOf(
    listOf(0xFF2A200C, 0xFF34270F, 0xFFF3EBDD, 0xFFB07B1F),
    listOf(0xFF0B0D17, 0xFF15192B, 0xFFF1F5F9, 0xFF6366F1),
    listOf(0xFF121212, 0xFF1E1E1E, 0xFFEAEAEA, 0xFF1DB954),
    listOf(0xFF161412, 0xFF231F1C, 0xFFF5EFE6, 0xFFE5A93C),
    listOf(0xFF0F1115, 0xFF1A1D24, 0xFFF3F4F6, 0xFF00E5FF),
)

class MainActivity : ComponentActivity() {
    private var future: ListenableFuture<MediaController>? = null
    private var player by mutableStateOf<MediaController?>(null)
    private var songs by mutableStateOf(listOf<Song>())
    private var version by mutableIntStateOf(0)
    private var granted by mutableStateOf(false)
    private val audio = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE
    private val ask = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { load() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { key(version) { App() } }
        request()
    }

    private fun request() {
        val needed = mutableListOf(audio)
        if (Build.VERSION.SDK_INT >= 33) needed += Manifest.permission.POST_NOTIFICATIONS
        if (Build.VERSION.SDK_INT >= 37) needed += "android.permission.ACCESS_LOCAL_NETWORK"
        ask.launch(needed.toTypedArray())
    }

    override fun onStart() {
        super.onStart()
        val f = MediaController.Builder(this, SessionToken(this, ComponentName(this, PlaybackService::class.java))).buildAsync()
        future = f
        f.addListener({ if (!f.isCancelled) player = runCatching { f.get() }.getOrNull() }, mainExecutor)
    }

    override fun onStop() {
        player = null
        future?.let { MediaController.releaseFuture(it) }
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        load()
    }

    private fun load() {
        granted = checkSelfPermission(audio) == PackageManager.PERMISSION_GRANTED
        if (!granted) return
        thread {
            val list = mutableListOf<Song>()
            val columns = mutableListOf("_id", "title", "artist", "album", "year", "date_added", "duration")
            if (Build.VERSION.SDK_INT >= 30) columns += "genre"
            contentResolver.query(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, columns.toTypedArray(), "is_music != 0", null, "title COLLATE NOCASE")?.use { c ->
                fun name(i: Int, unknown: String) = c.getString(i)?.trim()?.takeUnless { it.isEmpty() || it == "<unknown>" } ?: unknown
                while (c.moveToNext()) list += Song(c.getString(0), name(1, "Без названия"), name(2, "Неизвестный исполнитель"), name(3, "Без альбома"), if (columns.size > 7) name(7, "Без жанра") else "Без жанра", c.getInt(4), c.getLong(5), c.getLong(6))
            }
            runOnUiThread { songs = list }
        }
    }

    private fun play(list: List<Song>, index: Int) {
        player?.run {
            val items = list.map {
                val data = MediaMetadata.Builder().setTitle(it.title).setArtist(it.artist).setAlbumTitle(it.album).build()
                MediaItem.Builder().setMediaId(it.id).setMediaMetadata(data).build()
            }
            setMediaItems(items, index, 0L)
            prepare()
            play()
        }
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    private fun App() {
        val prefs = remember { getSharedPreferences("mytunes", MODE_PRIVATE) }
        var theme by remember { mutableIntStateOf(prefs.getInt("look", 4)) }
        var favs by remember { mutableStateOf(prefs.getStringSet("fav", emptySet())!!.toSet()) }
        var lists by remember {
            val json = JSONObject(prefs.getString("lists", "{}")!!)
            mutableStateOf(json.keys().asSequence().associateWith { k -> json.getJSONArray(k).let { a -> List(a.length()) { a.getString(it) } } })
        }
        var tab by remember { mutableIntStateOf(0) }
        var view by remember { mutableStateOf("Все") }
        var group by remember { mutableStateOf<String?>(null) }
        var query by remember { mutableStateOf<String?>(null) }
        var newName by remember { mutableStateOf<String?>(null) }
        var newTrack by remember { mutableStateOf<String?>(null) }
        var syncing by remember { mutableStateOf(false) }
        var topMenu by remember { mutableStateOf(false) }
        var full by remember { mutableStateOf(false) }
        var sheet by remember { mutableStateOf(false) }
        var themePick by remember { mutableStateOf(false) }
        var sort by remember { mutableIntStateOf(prefs.getInt("sort", 0)) }
        var scale by remember { mutableFloatStateOf(prefs.getFloat("scale", 1f)) }
        var compact by remember { mutableStateOf(prefs.getBoolean("compact", false)) }
        var showCard by remember { mutableStateOf(prefs.getBoolean("card", true)) }
        var hideShort by remember { mutableStateOf(prefs.getBoolean("short", false)) }
        var keepOn by remember { mutableStateOf(prefs.getBoolean("keepOn", false)) }
        val themeNames = listOf("Signature", "Индиго", "Минимализм", "Ночной винил", "Клубный")
        val sortNames = listOf("По названию", "По исполнителю", "Сначала новые", "По году")
        fun flag(key: String, value: Boolean) = prefs.edit().putBoolean(key, value).apply()
        fun nextSort() {
            sort = (sort + 1) % sortNames.size
            prefs.edit().putInt("sort", sort).apply()
        }
        fun save(next: Map<String, List<String>>) {
            lists = next
            prefs.edit().putString("lists", JSONObject(next.mapValues { JSONArray(it.value) }).toString()).apply()
        }
        fun like(id: String) {
            favs = if (id in favs) favs - id else favs + id
            prefs.edit().putStringSet("fav", favs).apply()
        }
        val now by produceState(Now(), player) {
            while (true) {
                value = player?.let { p ->
                    val m = p.mediaMetadata
                    Now(p.currentMediaItem?.mediaId, m.title?.toString() ?: "", m.artist?.toString() ?: "", m.albumTitle?.toString() ?: "", p.isPlaying, p.shuffleModeEnabled, p.repeatMode, p.currentPosition, p.duration.coerceAtLeast(1))
                } ?: Now()
                delay(500)
            }
        }
        val t = themes[theme % themes.size]
        val accent = Color(t[3])
        val card = Color(t[1])
        val soft = Color(0xFF9AA4B5)
        val byId = remember(songs) { songs.associateBy { it.id } }
        val field: ((Song) -> String)? = when (view) {
            "Исполнители" -> { s -> s.artist }
            "Альбомы" -> { s -> s.album }
            "Жанры" -> { s -> s.genre }
            "Годы" -> { s -> if (s.year > 0) s.year.toString() else "Без года" }
            else -> null
        }
        var shown = when {
            view == "Избранное" -> songs.filter { it.id in favs }
            view in lists -> lists.getValue(view).mapNotNull { byId[it] }
            else -> if (hideShort) songs.filter { it.duration >= 30_000 } else songs
        }
        if (view !in lists) shown = when (sort) {
            1 -> shown.sortedBy { it.artist.lowercase() }
            2 -> shown.sortedByDescending { it.added }
            3 -> shown.sortedByDescending { it.year }
            else -> shown
        }
        if (field != null && group != null) shown = shown.filter { field(it) == group }
        query?.let { q -> shown = shown.filter { "${it.title} ${it.artist} ${it.album} ${it.genre}".contains(q, ignoreCase = true) } }
        val scroll = rememberLazyListState()
        BackHandler(full || group != null || query != null || tab != 0) {
            if (full) full = false else if (group != null) group = null else if (query != null) query = null else tab = 0
        }

        @Composable
        fun controls(big: Boolean) {
            val size = if (big) 30.dp else 22.dp
            val box = if (big) 48.dp else 36.dp
            Act(Icons.shuffle, "Случайный порядок", if (now.shuffle) accent else Color.White, size, box) { player?.shuffleModeEnabled = !now.shuffle }
            Act(Icons.previous, "Назад", Color.White, size, box) { player?.seekToPrevious() }
            val toggle = { player?.let { if (it.isPlaying) it.pause() else if (it.mediaItemCount > 0) it.play() else if (shown.isNotEmpty()) play(shown, 0) }; Unit }
            val icon = if (now.playing) Icons.pause else Icons.play
            if (big) IconButton(toggle, Modifier.size(60.dp).background(Color.White, CircleShape)) { Icon(icon, "Играть или пауза", Modifier.size(32.dp), Color(0xFF0A0E14)) }
            else Act(icon, "Играть или пауза", Color.White, 26.dp, box, toggle)
            Act(Icons.next, "Дальше", Color.White, size, box) { player?.seekToNext() }
            Act(if (now.repeat == Player.REPEAT_MODE_ONE) Icons.repeatOne else Icons.repeat, "Повтор", if (now.repeat != Player.REPEAT_MODE_OFF) accent else Color.White, size, box) {
                player?.repeatMode = (now.repeat + 1) % 3
            }
        }

        SideEffect {
            if (keepOn && now.playing) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        val density = LocalDensity.current
        CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale * scale)) {
        MaterialTheme(colorScheme = darkColorScheme(background = Color(t[0]), surface = card, onBackground = Color(t[2]), onSurface = Color(t[2]), primary = accent)) {
            Surface(Modifier.fillMaxSize(), color = Color(t[0])) {
                Column(Modifier.safeDrawingPadding()) {
                    Row(Modifier.padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("MyTunes", Modifier.weight(1f), color = accent, fontSize = 34.sp, fontWeight = FontWeight.Medium)
                        Act(Icons.search, "Поиск", accent, 28.dp, 48.dp) { query = if (query == null) "" else null; if (tab > 1) tab = 0 }
                        Box {
                            Act(Icons.more, "Меню", accent, 28.dp, 48.dp) { topMenu = true }
                            DropdownMenu(topMenu, { topMenu = false }) {
                                DropdownMenuItem({ Text("Настройки") }, { topMenu = false; query = null; tab = 3 })
                            }
                        }
                    }
                    query?.let { q -> OutlinedTextField(q, { query = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp), label = { Text("Поиск") }, singleLine = true) }

                    if (tab <= 1) LazyColumn(Modifier.weight(1f), state = scroll) {
                        if (!granted) item {
                            Column(Modifier.padding(16.dp)) {
                                Text("Нужен доступ к музыке на телефоне.")
                                Button(onClick = { request() }) { Text("Разрешить") }
                            }
                        }
                        if (tab == 1) item {
                            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                Button(onClick = { newTrack = null; newName = "" }) { Text("+ Плейлист") }
                                OutlinedButton(onClick = { sheet = true }) { Text("Плейлисты (${lists.size})") }
                                TextButton(onClick = { nextSort() }) { Text(sortNames[sort]) }
                            }
                        }
                        if (view in lists) item {
                            Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text("Плейлист: $view", Modifier.weight(1f), color = accent, fontSize = 18.sp)
                                TextButton(onClick = { save(lists - view); view = "Все" }) { Text("Удалить") }
                            }
                        }
                        if (tab == 0 && query == null && showCard) item {
                            Box(Modifier.fillMaxWidth().padding(12.dp).clip(RoundedCornerShape(20.dp)).background(card).border(1.dp, accent.copy(alpha = 0.3f), RoundedCornerShape(20.dp))) {
                                Cover(now.id, Modifier.matchParentSize().alpha(0.18f))
                                Box(Modifier.matchParentSize().background(Brush.linearGradient(listOf(Color.Transparent, accent.copy(alpha = 0.18f)))))
                                Column(Modifier.padding(14.dp)) {
                                    Row {
                                        Cover(now.id, Modifier.size(132.dp))
                                        Column(Modifier.weight(1f).padding(start = 14.dp)) {
                                            Box(Modifier.fillMaxWidth().height(32.dp), contentAlignment = Alignment.CenterEnd) {
                                                now.id?.let { id -> Act(if (id in favs) Icons.liked else Icons.like, "Избранное", accent) { like(id) } }
                                            }
                                            Text(now.title.ifEmpty { "Выберите трек" }, fontSize = 20.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                            Text(now.artist, color = soft, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            Text(now.album, color = soft, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            SeekBar((now.position.toFloat() / now.duration).coerceIn(0f, 1f), accent) { player?.seekTo((it * now.duration).toLong()) }
                                            Row {
                                                Text(time(if (now.id == null) 0 else now.position), Modifier.weight(1f), color = soft, fontSize = 12.sp)
                                                Text(time(if (now.id == null) 0 else now.duration), color = soft, fontSize = 12.sp)
                                            }
                                        }
                                    }
                                    Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) { controls(true) }
                                }
                            }
                        }
                        item {
                            val tabs = if (tab == 1) listOf("Все", "Исполнители", "Альбомы", "Жанры", "Годы", "Избранное") else listOf("Все", "Исполнители", "Альбомы", "Избранное")
                            val icons = mapOf("Все" to Icons.note, "Исполнители" to Icons.person, "Альбомы" to Icons.album)
                            LazyRow(Modifier.padding(vertical = 6.dp), contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(tabs.size) { i ->
                                    val on = view == tabs[i]
                                    val color = if (on) Color(0xFF06131A) else Color(t[2])
                                    Row(Modifier.clip(CircleShape).background(if (on) accent else Color.Transparent).border(1.dp, if (on) accent else Color(0x33FFFFFF), CircleShape).clickable { view = tabs[i]; group = null }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Icon(icons[tabs[i]] ?: Icons.list, null, Modifier.size(18.dp), color)
                                        Text(tabs[i], Modifier.padding(start = 8.dp), color = color, fontSize = 14.sp)
                                    }
                                }
                            }
                        }
                        if (field != null && group == null) {
                            val groups = shown.groupingBy(field).eachCount().entries.sortedBy { it.key.lowercase() }
                            items(groups.size) { i -> Text("${groups[i].key}  ·  ${groups[i].value}", Modifier.fillMaxWidth().clickable { group = groups[i].key }.padding(horizontal = 20.dp, vertical = 16.dp)) }
                        } else {
                            items(shown.size) { i ->
                                val s = shown[i]
                                var menu by remember { mutableStateOf(false) }
                                Row(Modifier.fillMaxWidth().clickable { play(shown, i) }.padding(start = 14.dp, end = 4.dp, top = if (compact) 2.dp else 6.dp, bottom = if (compact) 2.dp else 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Cover(s.id, Modifier.size(if (compact) 40.dp else 60.dp))
                                    Column(Modifier.weight(1f).padding(start = 16.dp)) {
                                        Text(s.title, color = if (s.id == now.id) accent else Color(t[2]), fontSize = 17.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text("${s.artist} • ${s.album}", color = soft, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                    Act(if (s.id in favs) Icons.liked else Icons.like, "Избранное", if (s.id in favs) accent else soft) { like(s.id) }
                                    Box {
                                        Act(Icons.more, "Действия", soft) { menu = true }
                                        DropdownMenu(menu, { menu = false }) {
                                            DropdownMenuItem({ Text("Новый плейлист с этим треком") }, { menu = false; newTrack = s.id; newName = "" })
                                            lists.forEach { (name, ids) ->
                                                DropdownMenuItem({ Text((if (s.id in ids) "Убрать из: " else "В плейлист: ") + name) }, {
                                                    save(lists + (name to if (s.id in ids) ids - s.id else ids + s.id))
                                                    menu = false
                                                })
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    } else Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp)) {
                        if (tab == 2) {
                            Text("Получить музыку, плейлисты и избранное с компьютера по домашней сети.")
                            Button(onClick = { syncing = true }) { Text("Получить с ПК") }
                        } else {
                            Text("Настройки", color = accent, fontSize = 24.sp)
                            Setting("Тема", themeNames[theme % themes.size]) { themePick = true }
                            Setting("Размер текста", "${(scale * 100).toInt()} %") {
                                scale = if (scale >= 1.3f) 0.85f else scale + 0.15f
                                prefs.edit().putFloat("scale", scale).apply()
                            }
                            Setting("Сортировка списка", sortNames[sort]) { nextSort() }
                            Setting("Компактный список", checked = compact) { compact = !compact; flag("compact", compact) }
                            Setting("Карточка плеера на главной", checked = showCard) { showCard = !showCard; flag("card", showCard) }
                            Setting("Скрывать записи короче 30 секунд", checked = hideShort) { hideShort = !hideShort; flag("short", hideShort) }
                            Setting("Не гасить экран во время музыки", checked = keepOn) { keepOn = !keepOn; flag("keepOn", keepOn) }
                            Setting("Обновить медиатеку", "Треков: ${songs.size}") { load() }
                            Setting("О приложении", "MyTunes 0.2.0") {}
                        }
                    }

                    if (now.id != null) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp).clip(RoundedCornerShape(16.dp)).background(card).border(1.dp, accent.copy(alpha = 0.3f), RoundedCornerShape(16.dp)).clickable { full = true }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Cover(now.id, Modifier.size(44.dp))
                            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                                Text(now.title, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(now.artist, color = soft, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            controls(false)
                        }
                    }
                    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                        listOf("Главная" to Icons.home, "Библиотека" to Icons.note, "Синхронизация" to Icons.sync).forEachIndexed { i, (name, icon) ->
                            val color = if (tab == i) accent else soft
                            Column(Modifier.weight(1f).clickable { tab = i; group = null; view = "Все" }, horizontalAlignment = Alignment.CenterHorizontally) {
                                Icon(icon, null, Modifier.size(26.dp), color)
                                Text(name, color = color, fontSize = 11.sp, maxLines = 1)
                                Box(Modifier.padding(top = 3.dp).size(width = 44.dp, height = 3.dp).background(if (tab == i) accent else Color.Transparent))
                            }
                        }
                    }
                }
                if (full && now.id != null) Column(
                    Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(card, Color(t[0]))))
                        .pointerInput(Unit) { detectVerticalDragGestures { _, dy -> if (dy > 25) full = false } }
                        .safeDrawingPadding().padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Row(Modifier.fillMaxWidth()) { Act(Icons.down, "Свернуть", Color.White, 30.dp, 48.dp) { full = false } }
                    Cover(now.id, Modifier.weight(1f, fill = false).aspectRatio(1f))
                    Text(now.title, Modifier.padding(top = 24.dp), fontSize = 24.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(now.artist, color = soft, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(now.album, color = soft, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    now.id?.let { id -> Act(if (id in favs) Icons.liked else Icons.like, "Избранное", accent, 28.dp, 48.dp) { like(id) } }
                    SeekBar((now.position.toFloat() / now.duration).coerceIn(0f, 1f), accent) { player?.seekTo((it * now.duration).toLong()) }
                    Row {
                        Text(time(now.position), Modifier.weight(1f), color = soft, fontSize = 12.sp)
                        Text(time(now.duration), color = soft, fontSize = 12.sp)
                    }
                    Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) { controls(true) }
                }
                if (themePick) AlertDialog(
                    onDismissRequest = { themePick = false },
                    confirmButton = {},
                    title = { Text("Тема") },
                    text = {
                        Column {
                            themeNames.forEachIndexed { i, name ->
                                Setting(if (theme == i) "✓ $name" else name) { theme = i; prefs.edit().putInt("look", i).apply(); themePick = false }
                            }
                        }
                    },
                )
                if (sheet) ModalBottomSheet(onDismissRequest = { sheet = false }) {
                    Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 24.dp)) {
                        Text("Плейлисты", color = accent, fontSize = 22.sp)
                        TextButton(onClick = { sheet = false; newTrack = null; newName = "" }) { Text("+ Создать плейлист") }
                        lists.forEach { (name, ids) ->
                            Row(Modifier.fillMaxWidth().clickable { view = name; group = null; tab = 1; sheet = false }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(name)
                                    Text("Треков: ${ids.size}", color = soft, fontSize = 12.sp)
                                }
                                Act(Icons.play, "Слушать", accent) { val found = ids.mapNotNull { byId[it] }; if (found.isNotEmpty()) play(found, 0); sheet = false }
                                TextButton(onClick = { save(lists - name); if (view == name) view = "Все" }) { Text("✕") }
                            }
                        }
                    }
                }
                if (syncing) SyncDialog { syncing = false; load(); version++ }
                newName?.let { name ->
                    AlertDialog(
                        onDismissRequest = { newName = null },
                        title = { Text("Новый плейлист") },
                        text = { OutlinedTextField(name, { newName = it }, singleLine = true) },
                        confirmButton = {
                            TextButton(onClick = {
                                val n = name.trim()
                                if (n.isNotEmpty() && n !in lists && n !in listOf("Все", "Исполнители", "Альбомы", "Жанры", "Годы", "Избранное")) save(lists + (n to listOfNotNull(newTrack)))
                                newName = null
                            }) { Text("Создать") }
                        },
                    )
                }
            }
        }
        }
    }

    private fun time(ms: Long) = "%d:%02d".format(ms / 60000, ms / 1000 % 60)
}
