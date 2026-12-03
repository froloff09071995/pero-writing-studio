package app.pero.studio

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File

/**
 * «Перо» на Android. Проекты лежат в общей папке Documents/Pero, если пользователь разрешил
 * доступ к файлам (тогда её синхронизируют Syncthing, FolderSync и приложения облаков),
 * иначе — в папке внутри приложения. Приложение само ничего не отправляет в сеть.
 */
class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // Android 15+ рисует приложение под системными панелями: отступаем от них и от клавиатуры,
    // чтобы строка ввода не пряталась под клавиатурой.
    val content = findViewById<android.view.View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
      v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(Bridge(), "PeroAndroid")
  }

  private fun hasStorage(): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Environment.isExternalStorageManager()
    } else {
      checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
    }

  private fun projectsDir(): File {
    if (hasStorage()) {
      @Suppress("DEPRECATION")
      val shared = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS), "Pero")
      if (shared.isDirectory || shared.mkdirs()) return shared
    }
    return File(filesDir, "Projects").apply { mkdirs() }
  }

  private fun requestStorage() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val app = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName"))
      try {
        startActivity(app)
      } catch (e: Exception) {
        startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
      }
    } else {
      requestPermissions(
        arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE),
        1,
      )
    }
  }

  /** Копирует папку из ресурсов APK (`assets/<from>`) в `to`; уже существующие файлы не трогает. */
  private fun copyAssets(from: String, to: File) {
    val names = assets.list(from) ?: return
    if (names.isEmpty()) {
      if (!to.exists()) {
        to.parentFile?.mkdirs()
        assets.open(from).use { input -> to.outputStream().use { input.copyTo(it) } }
      }
      return
    }
    to.mkdirs()
    for (name in names) copyAssets("$from/$name", File(to, name))
  }

  /** Методы, доступные странице как `window.PeroAndroid`. */
  inner class Bridge {
    @JavascriptInterface
    fun projectsDir(): String = this@MainActivity.projectsDir().absolutePath

    @JavascriptInterface
    fun hasStorage(): Boolean = this@MainActivity.hasStorage()

    /** Пример проекта из ресурсов приложения — в папку `dest` (ресурсы APK обычным чтением файлов не видны). */
    @JavascriptInterface
    fun extractExample(dest: String): Boolean =
      try {
        copyAssets("examples/lighthouse", File(dest))
        File(dest, "project.json").isFile
      } catch (e: Exception) {
        false
      }

    @JavascriptInterface
    fun requestStorage() = runOnUiThread { this@MainActivity.requestStorage() }
  }
}
