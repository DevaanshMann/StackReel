package com.stackreel.engine

import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.provider.DocumentsProvider
import java.io.File
import java.io.FileNotFoundException
import java.util.UUID

/** A test-only folder whose rename can change document ID independently of MIME type. */
class ExportTestDocumentsProvider : DocumentsProvider() {
  data class Entry(val id: String, val name: String, val mime: String, val file: File, val canDelete: Boolean)

  var rootId = UUID.randomUUID().toString()
    private set
  var canDeleteNewDocuments = true
  var keepsMimeOnRename = false
  var nameAssignedOnRename: String? = null
  var delayRenamedChildInListing = false
  var storedPrefix: ByteArray? = null
  var streamReads = false
  private var unlistedId: String? = null
  var writeOpens = 0
    private set
  var renames = 0
    private set
  val documents = mutableMapOf<String, Entry>()

  override fun onCreate() = true

  fun reset() {
    documents.values.forEach { it.file.delete() }
    documents.clear()
    rootId = UUID.randomUUID().toString()
    writeOpens = 0
    renames = 0
    canDeleteNewDocuments = true
    keepsMimeOnRename = false
    nameAssignedOnRename = null
    delayRenamedChildInListing = false
    storedPrefix = null
    streamReads = false
    unlistedId = null
  }

  override fun isChildDocument(parentDocumentId: String, documentId: String) =
    parentDocumentId == rootId && documentId in documents

  override fun queryRoots(projection: Array<String>?): Cursor =
    MatrixCursor(projection ?: arrayOf(Root.COLUMN_ROOT_ID))

  override fun queryDocument(documentId: String, projection: Array<String>?): Cursor =
    rows(listOf(documentId), projection)

  override fun queryChildDocuments(parentDocumentId: String, projection: Array<String>?, sortOrder: String?): Cursor {
    require(parentDocumentId == rootId)
    val delayed = unlistedId ?: return rows(documents.keys, projection)
    return rows(documents.keys - delayed, projection).apply {
      extras = Bundle().apply { putBoolean(DocumentsContract.EXTRA_LOADING, true) }
    }
  }

  private fun rows(ids: Collection<String>, projection: Array<String>?): Cursor {
    val columns = projection ?: arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
      Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS)
    val cursor = MatrixCursor(columns)
    for (id in ids) {
      val root = id == rootId
      val entry = if (root) null else document(id)
      cursor.addRow(columns.map { column ->
        when (column) {
          Document.COLUMN_DOCUMENT_ID -> id
          Document.COLUMN_DISPLAY_NAME -> entry?.name ?: "Export tests"
          Document.COLUMN_MIME_TYPE -> entry?.mime ?: Document.MIME_TYPE_DIR
          Document.COLUMN_SIZE -> if (streamReads) null else entry?.file?.length()
          Document.COLUMN_FLAGS -> if (root) Document.FLAG_DIR_SUPPORTS_CREATE else
            Document.FLAG_SUPPORTS_WRITE or Document.FLAG_SUPPORTS_RENAME or
              (if (entry?.canDelete == true) Document.FLAG_SUPPORTS_DELETE else 0)
          else -> null
        }
      })
    }
    return cursor
  }

  fun document(id: String): Entry = documents[id] ?: throw FileNotFoundException(id)

  override fun createDocument(parentDocumentId: String, mimeType: String, displayName: String): String {
    require(parentDocumentId == rootId)
    unlistedId = null
    val id = UUID.randomUUID().toString()
    documents[id] = Entry(id, displayName, mimeType, File.createTempFile("provider-", null, context!!.cacheDir), canDeleteNewDocuments)
    return id
  }

  override fun openDocument(documentId: String, mode: String, signal: CancellationSignal?): ParcelFileDescriptor {
    val entry = document(documentId)
    if ('w' in mode) {
      writeOpens++
      storedPrefix?.let {
        // Simulate a short save without reporting an error to the writer.
        entry.file.writeBytes(it)
        return ParcelFileDescriptor.open(File("/dev/null"), ParcelFileDescriptor.MODE_WRITE_ONLY)
      }
    } else if (streamReads) {
      return openPipeHelper(Uri.EMPTY, entry.mime, null, Unit) { pipe, _, _, _, _ ->
        ParcelFileDescriptor.AutoCloseOutputStream(pipe).use { output ->
          entry.file.inputStream().use { it.copyTo(output) }
        }
      }
    }
    return ParcelFileDescriptor.open(entry.file, ParcelFileDescriptor.parseMode(mode))
  }

  override fun renameDocument(documentId: String, displayName: String): String {
    val old = document(documentId)
    val newId = UUID.randomUUID().toString()
    documents.remove(documentId)
    val actualName = nameAssignedOnRename ?: displayName
    val mime = if (!keepsMimeOnRename && actualName.endsWith(".mp4")) "video/mp4" else old.mime
    documents[newId] = old.copy(id = newId, name = actualName, mime = mime)
    if (delayRenamedChildInListing) unlistedId = newId
    renames++
    return newId
  }

  override fun deleteDocument(documentId: String) {
    if (!document(documentId).canDelete) throw UnsupportedOperationException("This folder cannot delete documents.")
    check(document(documentId).file.delete())
    documents.remove(documentId)
  }
}
