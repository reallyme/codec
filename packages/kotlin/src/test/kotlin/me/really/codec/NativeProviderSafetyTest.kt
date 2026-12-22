// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

package me.really.codec

import java.io.IOException
import java.io.InputStream
import java.nio.file.FileSystems
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.attribute.GroupPrincipal
import java.nio.file.attribute.PosixFileAttributeView
import java.nio.file.attribute.PosixFilePermissions
import java.nio.file.attribute.UserPrincipal
import java.nio.file.attribute.UserPrincipalLookupService
import java.nio.file.attribute.UserPrincipalNotFoundException
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class NativeProviderSafetyTest {
    private companion object {
        private const val MAX_FFI_REQUEST_BYTES = 1_048_576
        private const val MAX_PROTOBUF_REQUEST_BYTES = 16_781_312
        private const val MAX_PROTO_JSON_REQUEST_BYTES = 22_373_720
    }

    @Test
    fun boundedNativeReadsWipePartialInputOnFailure() {
        var observed: ByteArray? = null
        val interrupted =
            object : InputStream() {
                override fun read(): Int = throw IOException()

                override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
                    if (offset != 0) {
                        throw IOException()
                    }
                    observed = buffer
                    buffer[offset] = 1
                    return 1
                }
            }
        assertFailsWith<IOException> { readBounded(interrupted, 2) }
        assertTrue(assertNotNull(observed).all { it == 0.toByte() })
        val bytes = byteArrayOf(1, 2)
        assertContentEquals(bytes, readBounded(bytes.inputStream(), bytes.size))
        assertNull(readBounded(bytes.inputStream(), bytes.size - 1))
        assertNull(readBounded(bytes.inputStream(), -1))
        assertNull(readBounded(bytes.inputStream(), Int.MAX_VALUE))
    }

    @Test
    fun onlyAbsentProcStatusAllowsNameFallback() {
        val directory = Files.createTempDirectory("codec-identity-")
        val status = directory.resolve("status")
        try {
            assertEquals(PosixIdentity.Unavailable, readPosixIdentity(status))
            Files.writeString(status, "Uid:\t1000\t2000\t1000\t2000\n")
            val verified = readPosixIdentity(status)
            assertTrue(verified is PosixIdentity.Verified)
            assertEquals(2000, verified.uid)
            val valid = "Uid: 1 1 1 1\n"
            for (invalid in listOf(
                "",
                "Name: java\n",
                "Uid: 0 0 0 1\n",
                "Uid: 1 2 1 1\n",
                "Uid: bad 1 1 1\n",
                "Uid: 1 1 -1 1\n",
                "Uid: 1 1 1 1 1\n",
                "Uid: 1 4294967296 1 4294967296\n",
                valid + valid,
                valid + "x".repeat(65_536),
            )) {
                Files.writeString(status, invalid)
                assertEquals(PosixIdentity.Invalid, readPosixIdentity(status))
            }
            assertFalse(isTrustedNativePosixTempRootOwner(1000, "root", null, "root"))
            assertFalse(isTrustedNativePosixTempRootOwner(1000, "0", null, "0"))
            assertTrue(isTrustedNativePosixTempRootOwner(1000, "codec", null, "codec"))
        } finally {
            Files.deleteIfExists(status)
            Files.deleteIfExists(directory)
        }
    }

    @Test
    fun providerLoadingFailsClosed() {
        assertFailsWith<ReallyMeCodecException.InvalidInput> {
            ReallyMeCodecRustNativeProvider.loadLibrary("")
        }
        assertFailsWith<ReallyMeCodecException.ProviderFailure> {
            ReallyMeCodecRustNativeProvider.loadLibrary("/tmp/reallyme-codec-missing-library.dylib")
        }
    }

    @Test
    fun nativeAbiVersionAndLimitValidationFailsClosed() {
        assertTrue(NativeLibraryRuntime.isCompatibleAbiVersion(7))
        assertFalse(NativeLibraryRuntime.isCompatibleAbiVersion(6))
        assertFalse(NativeLibraryRuntime.isCompatibleAbiVersion(0))

        assertTrue(NativeLibraryRuntime.isCompatiblePackageVersion(0, 5, 2))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 5, 1))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 5, 3))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 4, 9))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 4, 8))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 4, 7))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 4, 6))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 4, 5))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 4, 4))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 4, 3))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 4, 2))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 4, 1))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 3, 6))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 4, 0))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 3, 5))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(0, 2, 6))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(1, 3, 6))
        assertFalse(NativeLibraryRuntime.isCompatiblePackageVersion(-1, -1, -1))

        // A NUL in the configured temporary root makes Path.of throw an
        // unchecked InvalidPathException; it must map to a typed refusal.
        assertNull(NativeLibraryRuntime.createPrivateExtractionDirectory("bad\u0000root"))

        assertTrue(NativeLibraryRuntime.isValidNativeLimit(1))
        assertTrue(NativeLibraryRuntime.isValidNativeLimit(Int.MAX_VALUE.toLong()))
        assertFalse(NativeLibraryRuntime.isValidNativeLimit(0))
        assertFalse(NativeLibraryRuntime.isValidNativeLimit(-1))
        assertFalse(
            NativeLibraryRuntime.isValidNativeLimit(Int.MAX_VALUE.toLong() + 1),
        )
    }

    @Test
    fun managedBoundariesRejectOversizedInputsBeforeSerialization() {
        val oversizedBase64 = "A".repeat(MAX_FFI_REQUEST_BYTES + 4)
        val oversizedJson = "\"" + "a".repeat(MAX_FFI_REQUEST_BYTES - 1) + "\""

        assertEquals(
            ReallyMeCodecException.InvalidInput::class,
            assertFailsWith<ReallyMeCodecException.InvalidInput> {
                ReallyMeCodec.base64Decode(oversizedBase64)
            }::class,
        )
        assertEquals(
            ReallyMeCodecException.InvalidInput::class,
            assertFailsWith<ReallyMeCodecException.InvalidInput> {
                ReallyMeCodec.canonicalizeJson(oversizedJson)
            }::class,
        )
        assertFailsWith<ReallyMeCodecException.InvalidInput> {
            ReallyMeCodec.canonicalizeJson("\uD800")
        }
    }

    @Test
    fun androidRuntimeUsesSystemLibraryPathInsteadOfClasspathResource() {
        assertTrue(
            NativeLibraryRuntime.isAndroidRuntime(
                runtimeName = "Android Runtime",
                vmName = "Dalvik",
                vmVendor = "The Android Project",
            ),
        )
        assertEquals(
            null,
            NativeLibraryRuntime.platformNativeResource(
                osName = "Linux",
                osArch = "aarch64",
                androidRuntime = true,
            ),
        )
    }

    @Test
    fun jvmRuntimeUsesBundledPlatformResourcePath() {
        assertFalse(
            NativeLibraryRuntime.isAndroidRuntime(
                runtimeName = "OpenJDK Runtime Environment",
                vmName = "OpenJDK 64-Bit Server VM",
                vmVendor = "Eclipse Adoptium",
            ),
        )
        assertEquals(
            NativeLibraryRuntime.NativeResource(
                fileName = "libreallyme_codec_ffi.so",
                path = "/me/really/codec/native/linux-aarch64/libreallyme_codec_ffi.so",
                digestPath = "/me/really/codec/native/linux-aarch64/libreallyme_codec_ffi.so.sha256",
            ),
            NativeLibraryRuntime.platformNativeResource(
                osName = "Linux",
                osArch = "aarch64",
                androidRuntime = false,
            ),
        )
    }

    @Test
    fun nativeDigestMetadataAndTempPermissionsFailClosed() {
        val digestHex = "ab".repeat(32)
        val expected =
            NativeLibraryRuntime.parseDigestMetadata(
                "$digestHex 4096\n".toByteArray(Charsets.US_ASCII),
            )
        assertEquals(4096L, expected?.size)
        assertContentEquals(ByteArray(32) { 0xab.toByte() }, expected?.sha256)

        assertNull(
            NativeLibraryRuntime.parseDigestMetadata(
                "${digestHex.uppercase()} 4096\n".toByteArray(Charsets.US_ASCII),
            ),
        )
        assertNull(
            NativeLibraryRuntime.parseDigestMetadata(
                "$digestHex 0\n".toByteArray(Charsets.US_ASCII),
            ),
        )
        assertNull(
            NativeLibraryRuntime.parseDigestMetadata(
                "$digestHex 134217729\n".toByteArray(Charsets.US_ASCII),
            ),
        )

        assertTrue(NativeLibraryRuntime.isSecurePosixTempMode(0x1ff or 0x200))
        assertTrue(NativeLibraryRuntime.isSecurePosixTempMode(0x1c0))
        assertFalse(NativeLibraryRuntime.isSecurePosixTempMode(0x1ff))
        assertTrue(NativeLibraryRuntime.isTrustedPosixTempOwner("root", "codec"))
        assertTrue(NativeLibraryRuntime.isTrustedPosixTempOwner("0", "?"))
        assertTrue(NativeLibraryRuntime.isTrustedPosixTempOwner("codec", "codec"))
        assertFalse(NativeLibraryRuntime.isTrustedPosixTempOwner("?", "?"))
        assertFalse(NativeLibraryRuntime.isTrustedPosixTempOwner("attacker", "codec"))
        assertEquals(
            1000830000,
            NativeLibraryRuntime.parsePosixProcStatusEffectiveUid(
                "Name:\tjava\nUid:\t1000830000\t1000830000\t1000830000\t1000830000\nGid:\t0\t0\t0\t0\n",
            ),
        )
        assertNull(
            NativeLibraryRuntime.parsePosixProcStatusEffectiveUid(
                "Name:\tjava\nUid:\t1000\t2000\t1000\t1000\n",
            ),
        )
        assertNull(NativeLibraryRuntime.parsePosixProcStatusEffectiveUid("Name:\tjava\nUid:\t-1\t-1\t-1\t-1\n"))
        assertNull(NativeLibraryRuntime.parsePosixProcStatusEffectiveUid("Name:\tjava\nUid:\t1000\n"))
        assertNull(NativeLibraryRuntime.parsePosixProcStatusEffectiveUid("Name:\tjava\n"))
        assertTrue(
            NativeLibraryRuntime.isTrustedPosixTempRootOwner(
                ownerUid = 0,
                ownerName = "root",
                currentEffectiveUid = 1000830000,
                currentUser = "?",
            ),
        )
        assertTrue(
            NativeLibraryRuntime.isTrustedPosixTempRootOwner(
                ownerUid = 1000830000,
                ownerName = "1000830000",
                currentEffectiveUid = 1000830000,
                currentUser = "?",
            ),
        )
        assertFalse(
            NativeLibraryRuntime.isTrustedPosixTempRootOwner(
                ownerUid = 2000,
                ownerName = "attacker",
                currentEffectiveUid = 1000830000,
                currentUser = "attacker",
            ),
        )
        assertFalse(
            NativeLibraryRuntime.isTrustedPosixTempRootOwner(
                ownerUid = 1000830000,
                ownerName = "?",
                currentEffectiveUid = null,
                currentUser = "?",
            ),
        )
        val current =
            java.nio.file.attribute
                .UserPrincipal { "DOMAIN\\codec" }
        val system =
            java.nio.file.attribute
                .UserPrincipal { "NT AUTHORITY\\SYSTEM" }
        val administrators =
            java.nio.file.attribute
                .UserPrincipal { "BUILTIN\\Administrators" }
        val spoofedCurrent =
            java.nio.file.attribute
                .UserPrincipal { "OTHER\\codec" }
        val spoofedSid =
            java.nio.file.attribute
                .UserPrincipal { "Administrators (S-1-5-32-544)" }
        assertTrue(NativeLibraryRuntime.isTrustedAclPrincipal(current, current, system, administrators))
        assertTrue(NativeLibraryRuntime.isTrustedAclPrincipal(system, current, system, administrators))
        assertTrue(
            NativeLibraryRuntime.isTrustedAclPrincipal(administrators, current, system, administrators),
        )
        assertFalse(
            NativeLibraryRuntime.isTrustedAclPrincipal(spoofedCurrent, current, system, administrators),
        )
        assertFalse(NativeLibraryRuntime.isTrustedAclPrincipal(spoofedSid, current, system, administrators))
        assertTrue(NativeLibraryRuntime.isTrustedAclPrincipal(current, current, null, null))
        assertFalse(NativeLibraryRuntime.isTrustedAclPrincipal(spoofedCurrent, current, null, null))
    }

    @Test
    fun nativeExtractionRejectsUnsafePosixRootAndCreatesPrivateDirectory() {
        val root = Files.createTempDirectory("reallyme-codec-loader-test-")
        val posixView =
            Files.getFileAttributeView(
                root,
                PosixFileAttributeView::class.java,
                LinkOption.NOFOLLOW_LINKS,
            )
        if (posixView == null) {
            Files.deleteIfExists(root)
            return
        }

        var extracted: java.nio.file.Path? = null
        var symlinkRoot: java.nio.file.Path? = null
        var symlinkExtracted: java.nio.file.Path? = null
        try {
            Files.setPosixFilePermissions(root, PosixFilePermissions.fromString("rwxrwxrwx"))
            assertNull(
                NativeLibraryRuntime.createPrivateExtractionDirectory(root.toString()),
            )

            Files.setPosixFilePermissions(root, PosixFilePermissions.fromString("rwx------"))
            extracted =
                NativeLibraryRuntime.createPrivateExtractionDirectory(
                    root.toString(),
                )
            assertEquals(
                PosixFilePermissions.fromString("rwx------"),
                extracted?.let { Files.getPosixFilePermissions(it, LinkOption.NOFOLLOW_LINKS) },
            )

            // Symlinked roots such as macOS /tmp -> /private/tmp resolve to
            // their real directory, which is then checked strictly.
            val linkPath = root.resolveSibling("${root.fileName}-link")
            symlinkRoot = Files.createSymbolicLink(linkPath, root)
            symlinkExtracted =
                NativeLibraryRuntime.createPrivateExtractionDirectory(
                    symlinkRoot.toString(),
                )
            assertNotNull(symlinkExtracted)

            // An insecure ancestor (world-writable without sticky bit) must
            // fail closed before creating any child directory inside the leaf.
            val privateChild =
                Files.createDirectory(
                    root.resolve("private-child"),
                    PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")),
                )
            try {
                Files.setPosixFilePermissions(root, PosixFilePermissions.fromString("rwxrwxrwx"))
                assertNull(
                    NativeLibraryRuntime.createPrivateExtractionDirectory(privateChild.toString()),
                )
                Files.list(privateChild).use { entries ->
                    assertEquals(0L, entries.count())
                }
            } finally {
                Files.setPosixFilePermissions(root, PosixFilePermissions.fromString("rwx------"))
                Files.deleteIfExists(privateChild)
            }
        } finally {
            symlinkExtracted?.let { Files.deleteIfExists(it) }
            symlinkRoot?.let { Files.deleteIfExists(it) }
            extracted?.let { Files.deleteIfExists(it) }
            Files.setPosixFilePermissions(root, PosixFilePermissions.fromString("rwx------"))
            Files.deleteIfExists(root)
        }
    }

    @Test
    fun windowsAclLookupUsesResolvedIdentityWhenSidTextIsUnavailable() {
        val system = UserPrincipal { "NT AUTHORITY\\SYSTEM" }
        val sidLookup =
            object : UserPrincipalLookupService() {
                override fun lookupPrincipalByName(name: String): UserPrincipal =
                    if (name == "S-1-5-18") {
                        system
                    } else {
                        throw UserPrincipalNotFoundException(name)
                    }

                override fun lookupPrincipalByGroupName(group: String): GroupPrincipal =
                    throw UserPrincipalNotFoundException(group)
            }
        val lookup =
            object : UserPrincipalLookupService() {
                override fun lookupPrincipalByName(name: String): UserPrincipal =
                    if (name == "NT AUTHORITY\\SYSTEM") {
                        system
                    } else {
                        throw UserPrincipalNotFoundException(name)
                    }

                override fun lookupPrincipalByGroupName(group: String): GroupPrincipal =
                    throw UserPrincipalNotFoundException(group)
            }
        assertEquals(
            system,
            NativeLibraryRuntime.lookupTrustedAclPrincipal(
                sidLookup,
                "S-1-5-18",
                "NT AUTHORITY\\SYSTEM",
            ),
        )
        assertEquals(
            system,
            NativeLibraryRuntime.lookupTrustedAclPrincipal(
                lookup,
                "S-1-5-18",
                "NT AUTHORITY\\SYSTEM",
            ),
        )
        assertFailsWith<UserPrincipalNotFoundException> {
            NativeLibraryRuntime.lookupTrustedAclPrincipal(
                lookup,
                "S-1-5-32-544",
                "BUILTIN\\Administrators",
            )
        }

        val domainPrincipal = UserPrincipal { "CORP\\codec" }
        val localPrincipal = UserPrincipal { "LOCAL\\codec" }
        val domainLookup =
            object : UserPrincipalLookupService() {
                override fun lookupPrincipalByName(name: String): UserPrincipal =
                    when (name) {
                        "CORP\\codec" -> domainPrincipal
                        "codec" -> localPrincipal
                        else -> throw UserPrincipalNotFoundException(name)
                    }

                override fun lookupPrincipalByGroupName(group: String): GroupPrincipal =
                    throw UserPrincipalNotFoundException(group)
            }
        assertEquals(
            domainPrincipal,
            NativeLibraryRuntime.resolveCurrentAclPrincipal(domainLookup, "codec", "CORP"),
        )
        assertEquals(
            localPrincipal,
            NativeLibraryRuntime.resolveCurrentAclPrincipal(domainLookup, "codec", "MISSING"),
        )
    }

    @Test
    fun windowsHostCreatesPrivateNativeExtractionDirectory() {
        if (NativeLibraryRuntime.normalizedOs(System.getProperty("os.name")) != "windows") {
            return
        }
        val lookup = FileSystems.getDefault().userPrincipalLookupService
        assertNotNull(
            NativeLibraryRuntime.lookupTrustedAclPrincipal(
                lookup,
                "S-1-5-18",
                "NT AUTHORITY\\SYSTEM",
            ),
        )
        assertNotNull(
            NativeLibraryRuntime.lookupTrustedAclPrincipal(
                lookup,
                "S-1-5-32-544",
                "BUILTIN\\Administrators",
            ),
        )
        val extracted = assertNotNull(NativeLibraryRuntime.createPrivateExtractionDirectory())
        Files.delete(extracted)
    }

    @Test
    fun nonEnglishLocalePreservesPlatformResolutionAndWindowsNormalization() {
        val previous = Locale.getDefault()
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"))
            assertEquals("windows", NativeLibraryRuntime.normalizedOs("WINDOWS 11"))
            assertEquals("linux", NativeLibraryRuntime.normalizedOs("LINUX"))
            assertEquals(
                NativeLibraryRuntime.NativeResource(
                    fileName = "reallyme_codec_ffi.dll",
                    path = "/me/really/codec/native/windows-x86_64/reallyme_codec_ffi.dll",
                    digestPath = "/me/really/codec/native/windows-x86_64/reallyme_codec_ffi.dll.sha256",
                ),
                NativeLibraryRuntime.platformNativeResource(
                    osName = "WINDOWS 11",
                    osArch = "AMD64",
                    androidRuntime = false,
                ),
            )
        } finally {
            Locale.setDefault(previous)
        }
    }

    @Test
    fun crossLaneEdgeCasesMatchTypedErrorsAndOutcomes() {
        val codec = configuredCodec()
        val dupMap =
            ReallyMeDeterministicCborValue.Map(
                listOf(
                    ReallyMeDeterministicCborMapEntry(
                        ReallyMeDeterministicCborMapKey.Text("dup"),
                        ReallyMeDeterministicCborValue.Null,
                    ),
                    ReallyMeDeterministicCborMapEntry(
                        ReallyMeDeterministicCborMapKey.Text("dup"),
                        ReallyMeDeterministicCborValue.Bool(true),
                    ),
                ),
            )
        assertFailsWith<ReallyMeCodecException> { codec.dagCborEncode(dupMap) }
        assertFailsWith<ReallyMeCodecException> { codec.deterministicCborEncode(dupMap) }

        assertFalse(codec.bindingTypeMatchesCodec("", "ed25519-pub"))
        assertFalse(codec.bindingTypeMatchesCodec("Ed25519VerificationKey2020", ""))
        assertFailsWith<ReallyMeCodecException> { codec.multicodecPrefixForName("") }
        assertFailsWith<ReallyMeCodecException> { codec.requireSupportedMulticodec("") }
        assertFailsWith<ReallyMeCodecException> { codec.multikeyEncode("", ByteArray(32)) }
        assertFailsWith<ReallyMeCodecException> {
            codec.validateKeyBinding("Ed25519VerificationKey2020", null, "z6Mkunknownprefix")
        }

        val oversizedCid = "b" + "a".repeat(MAX_FFI_REQUEST_BYTES + 16)
        assertFailsWith<ReallyMeCodecException.InvalidInput> { codec.tryParseCid(oversizedCid) }

        val encodedPem =
            codec.encodePem(
                ReallyMePemLabel.PUBLIC_KEY,
                byteArrayOf(1, 2, 3),
                ReallyMePemEncodeOptions(maxDerLen = 2 * 1024 * 1024),
            )
        val decodedPem =
            codec.decodePem(
                encodedPem,
                ReallyMePemDecodeOptions(
                    maxInputLen = 2 * 1024 * 1024,
                    maxDerLen = 2 * 1024 * 1024,
                ),
            )
        assertContentEquals(byteArrayOf(1, 2, 3), decodedPem.der())
    }

    private fun configuredCodec(): ReallyMeCodec {
        System
            .getProperty("reallyme.codec.testLibraryPath")
            ?.takeIf { it.isNotEmpty() }
            ?.let { ReallyMeCodecRustNativeProvider.loadLibrary(it) }
        return ReallyMeCodec
    }
}
