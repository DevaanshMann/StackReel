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
  private data class Entry(val id: String, val name: String, val mime: String?, val flags: Int)

  fun save(context: Context, sourceUri: String, treeUri: String, baseName: String): String {
    val source = LocalMedia.file(sourceUri).canonicalFile
    require(source.path.startsWith(context.cacheDir.canonicalPath + File.separator)) { "Choose a cached export." }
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
    return saveToTree(context, source, tree, baseName)
  }

  // Keep recovery and filename selection ordered when two saves reach the same folder.
  @Synchronized
  internal fun saveToTree(context: Context, source: File, tree: Uri, baseName: String): String {
    val expected = source.length()
    require(expected > 0) { "The cached export is empty." }
    val resolver = context.contentResolver
    val parentId = DocumentsContract.getTreeDocumentId(tree)
    val parent = DocumentsContract.buildDocumentUriUsingTree(tree, parentId)
    val prefs = context.getSharedPreferences("stackreel-pending-folder-exports", Context.MODE_PRIVATE)
    val nameKey = "$tree/name"
    val uriKey = "$tree/uri"
    val rejectedKey = "$tree/rejectedName"
    fun clearReceipt() = prefs.edit().remove(uriKey).remove(nameKey).remove(rejectedKey).apply()
    val previousUri = prefs.getString(uriKey, null)
    val previousName = prefs.getString(nameKey, null)
    if (previousUri != null && previousName != null) {
      deleteIfNamed(resolver, Uri.parse(previousUri), previousName, prefs.getBoolean(rejectedKey, false), recovering = true)
      clearReceipt()
    }

    val requested = "StackReel-${UUID.randomUUID()}.partial"
    val temp = DocumentsContract.createDocument(resolver, parent, "application/octet-stream", requested)
      ?: throw IOException("The folder could not create a temporary file.")
    val tempId = childId(context, tree, temp) ?: throw IOException("The folder did not create a new document.")
    var observed: Entry? = null
    val entry = try {
      val created = entry(resolver, temp) ?: throw IOException("The temporary file is missing.")
      observed = created
      // Providers can append their preferred extension to a requested display name.
      val requiredFlags = Document.FLAG_SUPPORTS_RENAME or Document.FLAG_SUPPORTS_DELETE
      check(created.id == tempId && (created.name == requested || created.name.startsWith("$requested.")) &&
        !created.name.endsWith(".mp4", ignoreCase = true) && !created.mime.isNullOrBlank() &&
        !created.mime.startsWith("video/", ignoreCase = true) &&
        created.mime != Document.MIME_TYPE_DIR && created.flags and requiredFlags == requiredFlags) {
        "This provider must support renaming and deleting temporary files. Choose another folder."
      }
      created
    } catch (failure: Exception) {
      // This is the URI just returned by createDocument. No publish has been attempted.
      if (observed != null && (observed.id != tempId || observed.mime == Document.MIME_TYPE_DIR ||
        (observed.name.endsWith(".mp4", ignoreCase = true) && !observed.name.startsWith(requested)))) throw failure
      try {
        check(DocumentsContract.deleteDocument(resolver, temp))
      } catch (cleanup: Exception) {
        throw IOException("The provider could not remove the empty temporary file. Choose another folder.", failure)
          .also { it.addSuppressed(cleanup) }
      }
      throw failure
    }
    var cleanupUri = temp
    var cleanupName = entry.name
    var rejectedName = false
    try {
      check(prefs.edit().putString(uriKey, temp.toString()).putString(nameKey, entry.name).remove(rejectedKey).commit()) {
        "Could not record the pending export."
      }
      val copied = source.inputStream().use { input ->
        val output = resolver.openOutputStream(temp, "w") ?: throw IOException("The folder could not open the temporary file.")
        output.use { input.copyTo(it, 64 * 1024) }
      }
      check(copied == expected) { "The cached export changed while saving." }
      val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId)
      val beforeRename = childNames(resolver, children)
      val name = availableName(beforeRename.values, baseName)
      val published = DocumentsContract.renameDocument(resolver, temp, name)
        ?: throw IOException("The folder could not publish the MP4.")
      val publishedId = childId(context, tree, published) ?: throw IOException("The provider returned a different folder.")
      val afterRename = childNames(resolver, children)
      val assigned = afterRename[publishedId]
      if (assigned == null || (publishedId != tempId && (publishedId in beforeRename || tempId in afterRename))) {
        throw IOException("The provider did not return the expected export. Choose another folder.")
      }
      // If an existing namesake disappeared, the provider may have replaced it. Leave that URI untouched.
      val namesakes = beforeRename.filter { (id, oldName) -> id != tempId && oldName.equals(assigned, ignoreCase = true) }
      if (namesakes.any { (id, oldName) -> afterRename[id] != oldName }) {
        throw IOException("The provider changed an existing file. Choose another folder.")
      }
      val duplicate = namesakes.isNotEmpty() || afterRename.any { (id, other) ->
        id != publishedId && other.equals(assigned, ignoreCase = true)
      }
      // Stash the returned child ID and the provider's actual display name, including any suffix it allocated.
      cleanupUri = published
      cleanupName = assigned
      rejectedName = duplicate || !assigned.endsWith(".mp4", ignoreCase = true) || assigned.dropLast(4).isBlank() ||
        assigned.any { it.isISOControl() || it == '/' || it == '\\' }
      check(prefs.edit().putString(uriKey, published.toString()).putString(nameKey, assigned)
        .putBoolean(rejectedKey, rejectedName).commit()) {
        "Could not record the published export."
      }
      val actual = entry(resolver, published)
      if (actual == null || actual.id != publishedId || actual.name != assigned || actual.mime == Document.MIME_TYPE_DIR || rejectedName) {
        throw IOException("The provider did not return the expected export. Choose another folder.")
      }
      if (!actual.mime.equals("video/mp4", ignoreCase = true)) {
        throw IOException("The provider did not recognize the published file as an MP4. Choose another folder.")
      }
      clearReceipt()
      return published.toString()
    } catch (failure: Exception) {
      try {
        deleteIfNamed(resolver, cleanupUri, cleanupName, rejectedName)
        clearReceipt()
      } catch (cleanup: Exception) {
        throw IOException("The provider could not remove the unfinished export. Choose another folder.", failure)
          .also { it.addSuppressed(cleanup) }
      }
      throw failure
    }
  }

  private fun childId(context: Context, tree: Uri, uri: Uri): String? {
    val treeId = DocumentsContract.getTreeDocumentId(tree)
    if (uri.authority != tree.authority || !DocumentsContract.isTreeUri(uri) || !DocumentsContract.isDocumentUri(context, uri) ||
      DocumentsContract.getTreeDocumentId(uri) != treeId) return null
    return DocumentsContract.getDocumentId(uri).takeUnless { it == treeId }
  }

  private fun entry(resolver: ContentResolver, uri: Uri): Entry? {
    val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS)
    return try {
      val cursor = resolver.query(uri, columns, null, null, null) ?: throw IOException("The folder is unavailable.")
      cursor.use { if (it.moveToFirst()) Entry(it.getString(0), it.getString(1), it.getString(2), it.getInt(3)) else null }
    } catch (_: FileNotFoundException) {
      null
    }
  }

  private fun deleteIfNamed(resolver: ContentResolver, uri: Uri, name: String, rejectedName: Boolean, recovering: Boolean = false) {
    // Some providers keep the same document ID after rename. Preserve already-published exports.
    val current = entry(resolver, uri) ?: return
    if (current.id != DocumentsContract.getDocumentId(uri) || current.name != name || current.mime == Document.MIME_TYPE_DIR) return
    val finalName = name.endsWith(".mp4", ignoreCase = true)
    if (finalName && !rejectedName && current.mime.equals("video/mp4", ignoreCase = true)) return
    val canDelete = current.flags and Document.FLAG_SUPPORTS_DELETE != 0
    if (recovering && !canDelete && !finalName && !rejectedName) return
    if (!canDelete || !DocumentsContract.deleteDocument(resolver, uri)) {
      throw IOException("The folder could not remove the interrupted export. Choose another folder.")
    }
  }

  private fun childNames(resolver: ContentResolver, children: Uri): Map<String, String> {
    val cursor = resolver.query(children, arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME), null, null, null)
      ?: throw IOException("The folder is unavailable.")
    val names = mutableMapOf<String, String>()
    cursor.use {
      while (it.moveToNext()) {
        names[it.getString(0)] = it.getString(1)
      }
    }
    return names
  }

  private fun availableName(existing: Collection<String>, base: String): String {
    val names = existing.mapTo(mutableSetOf()) { it.lowercase(Locale.ROOT) }
    var suffix = 0
    var candidate = "$base.mp4"
    while (candidate.lowercase(Locale.ROOT) in names) {
      suffix++
      candidate = "$base ($suffix).mp4"
    }
    return candidate
  }
}
