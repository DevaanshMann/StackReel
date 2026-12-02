package com.stackreel.engine

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.util.Locale
import java.util.UUID

internal object ScopedExportFile {
  private data class Entry(val name: String, val mime: String?, val flags: Int)

  // Keep recovery and filename selection ordered when two saves reach the same folder.
  @Synchronized
  fun save(context: Context, sourceUri: String, treeUri: String, baseName: String): String {
    val source = LocalMedia.file(sourceUri).canonicalFile
    require(source.path.startsWith(context.cacheDir.canonicalPath + File.separator)) { "Choose a cached export." }
    val expected = source.length()
    require(expected > 0) { "The cached export is empty." }
    require(baseName.isNotBlank() && baseName.length <= 100 &&
      baseName.none { it.isISOControl() || it in "/\\:*?\"<>|" }) { "Choose a valid export name." }

    // Expo's Directory.uri can add a trailing slash to the URI recorded by Android.
    val tree = Uri.parse(treeUri.trimEnd('/'))
    val resolver = context.contentResolver
    require(tree.scheme == ContentResolver.SCHEME_CONTENT && DocumentsContract.isTreeUri(tree) &&
      tree.pathSegments.size == 2 && resolver.persistedUriPermissions.any {
        it.isWritePermission && it.uri.toString().trimEnd('/') == tree.toString()
      }) {
      "Choose a writable folder."
    }
    val parentId = DocumentsContract.getTreeDocumentId(tree)
    val parent = DocumentsContract.buildDocumentUriUsingTree(tree, parentId)
    val prefs = context.getSharedPreferences("stackreel-pending-folder-exports", Context.MODE_PRIVATE)
    val nameKey = "$tree/name"
    val uriKey = "$tree/uri"
    val previousUri = prefs.getString(uriKey, null)
    val previousName = prefs.getString(nameKey, null)
    if (previousUri != null && previousName != null) {
      deleteIfNamed(resolver, Uri.parse(previousUri), previousName)
      prefs.edit().remove(uriKey).remove(nameKey).apply()
    }

    val requested = "StackReel-${UUID.randomUUID()}.partial"
    val temp = DocumentsContract.createDocument(resolver, parent, "application/octet-stream", requested)
      ?: throw IOException("The folder could not create a temporary file.")
    check(temp.authority == tree.authority && DocumentsContract.isDocumentUri(context, temp) &&
      DocumentsContract.getDocumentId(temp) != parentId) { "The folder did not create a new document." }
    val entry = try {
      val created = entry(resolver, temp) ?: throw IOException("The temporary file is missing.")
      // Providers can append their preferred extension to a requested display name.
      check((created.name == requested || created.name.startsWith("$requested.")) &&
        !created.name.endsWith(".mp4", ignoreCase = true) && created.mime != "video/mp4" &&
        created.mime != Document.MIME_TYPE_DIR && created.flags and Document.FLAG_SUPPORTS_RENAME != 0) {
        "Choose a folder that supports renaming temporary files."
      }
      created
    } catch (failure: Exception) {
      // This is the URI just returned by createDocument. No publish has been attempted.
      runCatching { DocumentsContract.deleteDocument(resolver, temp) }
      throw failure
    }
    try {
      check(prefs.edit().putString(uriKey, temp.toString()).putString(nameKey, entry.name).commit()) {
        "Could not record the pending export."
      }
      val copied = source.inputStream().use { input ->
        val output = resolver.openOutputStream(temp, "w") ?: throw IOException("The folder could not open the temporary file.")
        output.use { input.copyTo(it, 64 * 1024) }
      }
      check(copied == expected) { "The cached export changed while saving." }
      val name = availableName(resolver, tree, parentId, baseName)
      val published = DocumentsContract.renameDocument(resolver, temp, name)
        ?: throw IOException("The folder could not publish the MP4.")
      prefs.edit().remove(uriKey).remove(nameKey).apply()
      return published.toString()
    } catch (failure: Exception) {
      runCatching {
        deleteIfNamed(resolver, temp, entry.name)
        prefs.edit().remove(uriKey).remove(nameKey).apply()
      }
      throw failure
    }
  }

  private fun entry(resolver: ContentResolver, uri: Uri): Entry? {
    val columns = arrayOf(Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS)
    return try {
      val cursor = resolver.query(uri, columns, null, null, null) ?: throw IOException("The folder is unavailable.")
      cursor.use { if (it.moveToFirst()) Entry(it.getString(0), it.getString(1), it.getInt(2)) else null }
    } catch (_: FileNotFoundException) {
      null
    }
  }

  private fun deleteIfNamed(resolver: ContentResolver, uri: Uri, name: String) {
    // Some providers keep the same document ID after rename. Preserve already-published exports.
    val current = entry(resolver, uri) ?: return
    if (current.name == name && current.mime != Document.MIME_TYPE_DIR && !DocumentsContract.deleteDocument(resolver, uri)) {
      throw IOException("The folder could not remove the interrupted export.")
    }
  }

  private fun availableName(resolver: ContentResolver, tree: Uri, parentId: String, base: String): String {
    val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
    val cursor = resolver.query(children, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)
      ?: throw IOException("The folder is unavailable.")
    val names = mutableSetOf<String>()
    cursor.use {
      while (it.moveToNext()) {
        val name = it.getString(0) ?: continue
        if (name.startsWith(base, ignoreCase = true)) names.add(name.lowercase(Locale.ROOT))
      }
    }
    var suffix = 0
    var candidate = "$base.mp4"
    while (candidate.lowercase(Locale.ROOT) in names) {
      suffix++
      candidate = "$base ($suffix).mp4"
    }
    return candidate
  }
}
