package com.stackreel.engine

import android.content.ContentProviderClient
import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.io.IOException

class ScopedExportFileTest {
  private lateinit var context: Context
  private lateinit var client: ContentProviderClient
  private lateinit var provider: ExportTestDocumentsProvider
  private lateinit var source: File
  private lateinit var tree: Uri

  @Before fun openFolder() {
    context = InstrumentationRegistry.getInstrumentation().context
    val authority = "${context.packageName}.export-test-documents"
    client = checkNotNull(context.contentResolver.acquireContentProviderClient(authority))
    provider = client.localContentProvider as ExportTestDocumentsProvider
    provider.reset()
    tree = DocumentsContract.buildTreeDocumentUri(authority, provider.rootId)
    source = File.createTempFile("scoped-export-test-", ".mp4", context.cacheDir)
    source.writeBytes(byteArrayOf(1, 3, 5, 7))
  }

  @After fun closeFolder() {
    if (::source.isInitialized) source.delete()
    if (::provider.isInitialized) provider.reset()
    if (::client.isInitialized) client.close()
  }

  private fun save() = ScopedExportFile.saveToTree(context, source, tree, "Export")

  @Test fun shortSaveKeepsThePreviousMovieAndCanBeRetried() {
    val existing = provider.createDocument(provider.rootId, "video/mp4", "Export.mp4")
    val original = byteArrayOf(8, 6, 4, 2)
    provider.document(existing).file.writeBytes(original)
    provider.storedPrefix = source.readBytes().dropLast(1).toByteArray()

    val error = assertThrows(IOException::class.java) { save() }
    assertTrue(error.message.orEmpty().contains("incomplete"))
    assertEquals(1, provider.writeOpens)
    assertEquals(0, provider.renames)
    assertEquals(setOf(existing), provider.documents.keys)
    assertArrayEquals(original, provider.document(existing).file.readBytes())

    provider.storedPrefix = null
    val saved = provider.document(DocumentsContract.getDocumentId(Uri.parse(save())))
    assertEquals("Export (1).mp4", saved.name)
    assertArrayEquals(source.readBytes(), saved.file.readBytes())
    assertArrayEquals(original, provider.document(existing).file.readBytes())
  }

  @Test fun streamingProviderWithoutLengthMustReturnTheWholeMovie() {
    provider.streamReads = true
    provider.storedPrefix = source.readBytes().dropLast(1).toByteArray()
    assertThrows(IOException::class.java) { save() }
    assertEquals(0, provider.renames)
    assertTrue(provider.documents.isEmpty())

    provider.storedPrefix = null
    val saved = provider.document(DocumentsContract.getDocumentId(Uri.parse(save())))
    assertArrayEquals(source.readBytes(), saved.file.readBytes())
    assertEquals(1, provider.renames)
  }

  @Test fun renameThatKeepsTemporaryMimeFailsAndRemovesOnlyTheCreatedDocument() {
    val existing = provider.createDocument(provider.rootId, "video/mp4", "Export.mp4")
    val originalBytes = byteArrayOf(8, 6, 4, 2)
    provider.document(existing).file.writeBytes(originalBytes)
    provider.keepsMimeOnRename = true

    assertThrows(Exception::class.java) { save() }

    assertEquals(1, provider.writeOpens)
    assertEquals(1, provider.renames)
    assertEquals(setOf(existing), provider.documents.keys)
    assertEquals("Export.mp4", provider.document(existing).name)
    assertArrayEquals(originalBytes, provider.document(existing).file.readBytes())
  }

  @Test fun providerAdjustedMovieNamePublishesNewIdAndPreservesExistingFile() {
    val originalId = provider.createDocument(provider.rootId, "video/mp4", "Original.mp4")
    val originalBytes = byteArrayOf(7, 5, 3, 1)
    provider.document(originalId).file.writeBytes(originalBytes)
    provider.nameAssignedOnRename = "Export (1).mp4"

    val savedId = DocumentsContract.getDocumentId(Uri.parse(save()))

    val saved = provider.document(savedId)
    assertEquals(setOf(originalId, savedId), provider.documents.keys)
    assertEquals(1, provider.renames)
    assertEquals("Export (1).mp4", saved.name)
    assertEquals("video/mp4", saved.mime)
    assertArrayEquals(source.readBytes(), saved.file.readBytes())
    assertEquals("Original.mp4", provider.document(originalId).name)
    assertArrayEquals(originalBytes, provider.document(originalId).file.readBytes())
  }

  @Test fun loadingChildListingCanOmitTheRenamedIdWhileItsMovieAlreadyOpens() {
    val originalId = provider.createDocument(provider.rootId, "video/mp4", "Export.mp4")
    val originalBytes = byteArrayOf(3, 1, 4)
    provider.document(originalId).file.writeBytes(originalBytes)
    provider.delayRenamedChildInListing = true

    val first = Uri.parse(save())
    val firstId = DocumentsContract.getDocumentId(first)
    val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, provider.rootId)
    val ids = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
    checkNotNull(context.contentResolver.query(children, ids, null, null, null)).use { listing ->
      assertTrue(listing.extras.getBoolean(DocumentsContract.EXTRA_LOADING))
      val listed = mutableSetOf<String>()
      while (listing.moveToNext()) listed.add(listing.getString(0))
      assertEquals(setOf(originalId), listed)
    }
    assertEquals("video/mp4", context.contentResolver.getType(first))
    assertArrayEquals(source.readBytes(), context.contentResolver.openInputStream(first)!!.use { it.readBytes() })
    assertEquals(setOf(originalId, firstId), provider.documents.keys)

    val secondId = DocumentsContract.getDocumentId(Uri.parse(save()))
    assertEquals(setOf(originalId, firstId, secondId), provider.documents.keys)
    assertEquals(2, provider.renames)
    assertEquals("Export (1).mp4", provider.document(firstId).name)
    assertEquals("Export (2).mp4", provider.document(secondId).name)
    assertArrayEquals(source.readBytes(), provider.document(secondId).file.readBytes())
    assertArrayEquals(originalBytes, provider.document(originalId).file.readBytes())
  }

  @Test fun renameWithoutDeleteIsRejectedBeforeStreamingAndLaterCapableSaveWorks() {
    provider.canDeleteNewDocuments = false

    assertThrows(Exception::class.java) { save() }

    assertEquals(0, provider.writeOpens)
    assertEquals(0, provider.renames)
    assertTrue(provider.documents.values.all { it.file.length() == 0L && it.mime != "video/mp4" })
    provider.canDeleteNewDocuments = true

    val savedId = DocumentsContract.getDocumentId(Uri.parse(save()))
    val saved = provider.document(savedId)
    assertEquals(1, provider.writeOpens)
    assertEquals(1, provider.renames)
    assertEquals("Export.mp4", saved.name)
    assertEquals("video/mp4", saved.mime)
    assertArrayEquals(source.readBytes(), saved.file.readBytes())
  }
}
