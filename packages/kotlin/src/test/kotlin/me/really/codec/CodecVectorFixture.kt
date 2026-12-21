// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

package me.really.codec

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

internal class CodecVectors private constructor(private val values: JsonObject) {
    fun string(key: String): String {
        val field = assertNotNull(values[key], "missing codec vector string")
        assertTrue(field.isJsonPrimitive && field.asJsonPrimitive.isString, "expected a string vector")
        return field.asString
    }

    fun int(key: String): Int = integer(values, key)

    fun hexBytes(key: String): ByteArray = string(key).hexToBytes()

    companion object {
        fun load(): CodecVectors {
            val root = File(System.getProperty("user.dir"))
            val candidates =
                listOf(
                    File(root, "vectors/codec-vectors.json"),
                    File(root, "../../vectors/codec-vectors.json"),
                )
            val file = assertNotNull(candidates.firstOrNull { it.isFile }, "missing codec vector manifest")
            return parse(file.readText(Charsets.UTF_8))
        }

        // Other suites use the same property names with independent expected values.
        fun parse(text: String): CodecVectors {
            val manifest = JsonParser.parseString(text)
            assertTrue(manifest.isJsonObject, "expected codec vector manifest")
            val root = manifest.asJsonObject
            assertEquals(2, integer(root, "schemaVersion"), "unsupported codec vector schema")
            val vectors = assertNotNull(root["vectors"], "missing codec vectors")
            assertTrue(vectors.isJsonObject, "expected codec vector object")
            return CodecVectors(vectors.asJsonObject)
        }

        private fun integer(values: JsonObject, key: String): Int {
            val field = assertNotNull(values[key], "missing codec vector number")
            assertTrue(field.isJsonPrimitive && field.asJsonPrimitive.isNumber, "expected a numeric vector")
            return assertNotNull(field.asString.toIntOrNull(), "expected an exact integer vector")
        }
    }
}

internal fun String.hexToBytes(): ByteArray {
    assertEquals(0, length % 2, "hex vector must have even length")
    return ByteArray(length / 2) { index ->
        substring(index * 2, index * 2 + 2).toInt(16).toByte()
    }
}

internal fun ByteArray.toLowerHex(): String =
    joinToString(separator = "") { byte -> "%02x".format(byte.toInt() and 0xff) }

class CodecVectorFixtureTest {
    @Test
    fun vectorsAreScopedToTheirOwnSection() {
        val vectors =
            CodecVectors.parse(
                """{"schemaVersion":2,"vectors":{"text":"a\nb","size":0},"other":{"text":"wrong","size":9}}""",
            )
        assertEquals("a\nb", vectors.string("text"))
        assertEquals(0, vectors.int("size"))
        assertFailsWith<AssertionError> { vectors.int("text") }
        assertFailsWith<AssertionError> { vectors.string("size") }
        assertFailsWith<AssertionError> { vectors.string("missing") }
    }

    @Test
    fun invalidSchemaAndInexactNumbersCannotSupplyExpectedValues() {
        for (input in listOf("""{"schemaVersion":"2","vectors":{}}""", """{"schemaVersion":2,"vectors":[]}""")) {
            assertFailsWith<AssertionError> { CodecVectors.parse(input) }
        }
        val vectors = CodecVectors.parse("""{"schemaVersion":2,"vectors":{"wide":2147483648,"fraction":1.5}}""")
        assertFailsWith<AssertionError> { vectors.int("wide") }
        assertFailsWith<AssertionError> { vectors.int("fraction") }
        assertFailsWith<AssertionError> { "abc".hexToBytes() }
    }
}
