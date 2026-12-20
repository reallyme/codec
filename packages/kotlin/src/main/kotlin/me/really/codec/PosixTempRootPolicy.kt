// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

package me.really.codec

import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.PosixFileAttributeView
import java.nio.file.attribute.PosixFilePermissions

private const val POSIX_GROUP_WRITE: Int = 0x10
private const val POSIX_OTHER_WRITE: Int = 0x02
private const val POSIX_STICKY: Int = 0x200
private const val PROC_STATUS_MAX_BYTES: Int = 65_536

private val procWhitespacePattern: Regex = Regex("\\s+")

internal fun isSecureNativePosixTempMode(mode: Int): Boolean {
    val writableByAnotherPrincipal =
        (mode and (POSIX_GROUP_WRITE or POSIX_OTHER_WRITE)) != 0
    return !writableByAnotherPrincipal || (mode and POSIX_STICKY) != 0
}

internal fun isTrustedNativePosixTempOwner(owner: String, currentUser: String): Boolean =
    owner == "root" ||
        owner == "0" ||
        (currentUser.isNotEmpty() && currentUser != "?" && owner == currentUser)

internal fun isTrustedNativePosixTempRootOwner(
    ownerUid: Int,
    ownerName: String,
    currentEffectiveUid: Int?,
    currentUser: String,
): Boolean =
    when {
        ownerUid == 0 -> true
        currentEffectiveUid != null -> ownerUid == currentEffectiveUid
        // The numeric owner is already known to be non-root.
        else -> ownerName != "root" && ownerName != "0" && isTrustedNativePosixTempOwner(ownerName, currentUser)
    }

internal fun parseProcSelfEffectiveUid(statusText: String): Int? {
    var resolved: Int? = null
    for (line in statusText.lineSequence()) {
        if (!line.startsWith("Uid:")) {
            continue
        }
        if (resolved != null) {
            return null
        }
        val fields = line.substring(4).trim().split(procWhitespacePattern)
        // Linux reports real, effective, saved and filesystem UIDs in that order.
        if (fields.size != 4 || fields.any { field -> field.any { it !in '0'..'9' } || field.toUIntOrNull() == null }) {
            return null
        }
        val effective = fields[1].toIntOrNull() ?: return null
        val filesystem = fields[3].toIntOrNull() ?: return null
        if (effective < 0 || effective != filesystem) {
            return null
        }
        resolved = effective
    }
    return resolved
}

internal sealed interface PosixIdentity {
    object Unavailable : PosixIdentity

    object Invalid : PosixIdentity

    class Verified(val uid: Int) : PosixIdentity
}

internal fun readPosixIdentity(statusPath: Path): PosixIdentity {
    // Only an absent procfs permits name-based checks. A failed read or
    // conflicting kernel credentials must never relax the ownership policy.
    val stream =
        try {
            Files.newInputStream(statusPath, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)
        } catch (_: NoSuchFileException) {
            return PosixIdentity.Unavailable
        }
    val raw = stream.use { readBounded(it, PROC_STATUS_MAX_BYTES) } ?: return PosixIdentity.Invalid
    return try {
        val uid = parseProcSelfEffectiveUid(raw.toString(StandardCharsets.US_ASCII))
        if (uid == null) PosixIdentity.Invalid else PosixIdentity.Verified(uid)
    } finally {
        raw.fill(0)
    }
}

internal fun createVerifiedPosixExtractionDirectory(root: Path): Path? {
    val identity = readPosixIdentity(Path.of("/proc/self/status"))
    val currentEffectiveUid =
        when (identity) {
            PosixIdentity.Invalid -> return null
            PosixIdentity.Unavailable -> null
            is PosixIdentity.Verified -> identity.uid
        }
    val currentUser = if (currentEffectiveUid == null) System.getProperty("user.name").orEmpty() else ""
    // Establish trust in each parent before accessing its children.
    if (!isSecurePosixDirectoryChain(root, currentEffectiveUid, currentUser)) {
        return null
    }
    val privatePermissions = PosixFilePermissions.fromString("rwx------")
    val created =
        Files.createTempDirectory(
            root,
            "reallyme-codec-native-",
            PosixFilePermissions.asFileAttribute(privatePermissions),
        )
    if (!verifyCreatedPosixDirectory(created, privatePermissions, currentEffectiveUid)) {
        Files.deleteIfExists(created)
        return null
    }
    return created
}

private fun isSecurePosixDirectoryChain(root: Path, currentEffectiveUid: Int?, currentUser: String): Boolean {
    val ancestors = generateSequence(root) { it.parent }.toList()
    for (current in ancestors.asReversed()) {
        val view =
            Files.getFileAttributeView(
                current,
                PosixFileAttributeView::class.java,
                LinkOption.NOFOLLOW_LINKS,
            ) ?: return false
        val attributes = view.readAttributes()
        if (!attributes.isDirectory) {
            return false
        }
        val mode =
            Files.getAttribute(
                current,
                "unix:mode",
                LinkOption.NOFOLLOW_LINKS,
            ) as? Int ?: return false
        val ownerUid =
            Files.getAttribute(
                current,
                "unix:uid",
                LinkOption.NOFOLLOW_LINKS,
            ) as? Int ?: return false
        if (!isSecureNativePosixTempMode(mode)) {
            return false
        }
        if (
            !isTrustedNativePosixTempRootOwner(
                ownerUid = ownerUid,
                ownerName = attributes.owner().name,
                currentEffectiveUid = currentEffectiveUid,
                currentUser = currentUser,
            )
        ) {
            return false
        }
    }
    return true
}

private fun verifyCreatedPosixDirectory(
    created: Path,
    expectedPermissions: Set<java.nio.file.attribute.PosixFilePermission>,
    currentEffectiveUid: Int?,
): Boolean {
    if (!Files.isDirectory(created, LinkOption.NOFOLLOW_LINKS)) {
        return false
    }
    if (Files.getPosixFilePermissions(created, LinkOption.NOFOLLOW_LINKS) != expectedPermissions) {
        return false
    }
    if (currentEffectiveUid != null) {
        val createdUid =
            Files.getAttribute(
                created,
                "unix:uid",
                LinkOption.NOFOLLOW_LINKS,
            ) as? Int ?: return false
        if (createdUid != currentEffectiveUid) {
            return false
        }
    }
    return true
}
