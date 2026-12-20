// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

#if canImport(CryptoKit)
    import CryptoKit
#endif
#if canImport(Darwin)
    import Darwin
#endif
import Foundation

/// Runtime handle for the ReallyMe codec symbols in the Rust C ABI library.
final class LoadedCodecLibrary: @unchecked Sendable {
    private let handle: UnsafeMutableRawPointer
    private let requiredIdentity: LoadedFileIdentity

    convenience init(verificationRequest request: ReallyMeProtoCodecVerifiedLibraryRequest)
        throws(ReallyMeCodecError)
    {
        let path = request.absolutePath
        let expectedSHA256 = Array(request.expectedSha256)
        #if canImport(CryptoKit) && canImport(Darwin)
            guard expectedSHA256.count == SHA256.byteCount,
                (path as NSString).isAbsolutePath
            else {
                throw ReallyMeCodecError.dynamicLibraryNotFound
            }
            let resolvedPath = URL(fileURLWithPath: path).resolvingSymlinksInPath().path
            let (hashedIdentity, digest) = try Self.streamHashRegularFile(
                at: resolvedPath,
                maximumBytes: Int64(ReallyMeCodecRustCAbiLibrary.maximumVerifiedLibraryBytes)
            )
            guard digest == expectedSHA256,
                LoadedFileIdentity(path: resolvedPath) == hashedIdentity
            else {
                throw ReallyMeCodecError.dynamicLibraryLoadFailed
            }
            try self.init(resolvedPath: resolvedPath, requiredIdentity: hashedIdentity)
        #else
            _ = path
            _ = expectedSHA256
            throw ReallyMeCodecError.unsupportedPlatform
        #endif
    }

    convenience init(loadRequest request: ReallyMeProtoCodecLibraryLoadRequest) throws(ReallyMeCodecError) {
        let path = request.absolutePath
        #if canImport(Darwin)
            guard (path as NSString).isAbsolutePath else {
                throw ReallyMeCodecError.dynamicLibraryNotFound
            }
            let resolvedPath = URL(fileURLWithPath: path).resolvingSymlinksInPath().path
            guard let identity = LoadedFileIdentity(path: resolvedPath) else {
                throw ReallyMeCodecError.dynamicLibraryNotFound
            }
            try self.init(resolvedPath: resolvedPath, requiredIdentity: identity)
        #else
            _ = path
            throw ReallyMeCodecError.unsupportedPlatform
        #endif
    }

    /// Symbol used to locate the image that `dlopen` actually mapped.
    private static let identitySymbol = "rm_codec_abi_version"

    private init(resolvedPath: String, requiredIdentity: LoadedFileIdentity) throws(ReallyMeCodecError) {
        #if canImport(Darwin)
            // dyld consults these variables before the absolute path, so a
            // matching candidate would be mapped, and its initializers run,
            // instead of the requested file.
            guard
                !Self.dyldOverrideCandidates(for: resolvedPath).contains(where: { candidate in
                    guard let candidateIdentity = LoadedFileIdentity(path: candidate) else {
                        return false
                    }
                    return candidateIdentity != requiredIdentity
                })
            else {
                throw ReallyMeCodecError.dynamicLibraryLoadFailed
            }
            // Device/inode alone miss in-place writes. Compare mutation state
            // immediately before loading and again after dyld maps the image.
            guard LoadedFileIdentity(path: resolvedPath) == requiredIdentity else {
                throw ReallyMeCodecError.dynamicLibraryLoadFailed
            }
            guard let loadedHandle = dlopen(resolvedPath, RTLD_NOW | RTLD_LOCAL) else {
                throw ReallyMeCodecError.dynamicLibraryLoadFailed
            }
            guard Self.loadedImageIdentity(handle: loadedHandle) == requiredIdentity,
                LoadedFileIdentity(path: resolvedPath) == requiredIdentity
            else {
                dlclose(loadedHandle)
                throw ReallyMeCodecError.dynamicLibraryLoadFailed
            }
            handle = loadedHandle
            self.requiredIdentity = requiredIdentity
        #else
            _ = resolvedPath
            _ = requiredIdentity
            throw ReallyMeCodecError.unsupportedPlatform
        #endif
    }

    #if canImport(CryptoKit) && canImport(Darwin)
        private static func streamHashRegularFile(
            at resolvedPath: String,
            maximumBytes: Int64
        ) throws(ReallyMeCodecError) -> (LoadedFileIdentity, [UInt8]) {
            let fileDescriptor = open(resolvedPath, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
            guard fileDescriptor >= 0 else {
                throw ReallyMeCodecError.dynamicLibraryNotFound
            }
            defer {
                _ = close(fileDescriptor)
            }
            guard let identity = LoadedFileIdentity(fileDescriptor: fileDescriptor),
                identity.size > 0,
                identity.size <= maximumBytes
            else {
                throw ReallyMeCodecError.dynamicLibraryNotFound
            }
            var hasher = SHA256()
            var chunk = [UInt8](repeating: 0, count: 65_536)
            var totalRead: Int64 = 0
            while true {
                let bytesRead = chunk.withUnsafeMutableBytes { buffer in
                    guard let baseAddress = buffer.baseAddress else {
                        return -1
                    }
                    return read(fileDescriptor, baseAddress, buffer.count)
                }
                if bytesRead < 0 {
                    if errno == EINTR {
                        continue
                    }
                    throw ReallyMeCodecError.dynamicLibraryLoadFailed
                }
                if bytesRead == 0 {
                    break
                }
                let (nextTotal, overflow) = totalRead.addingReportingOverflow(Int64(bytesRead))
                guard !overflow, nextTotal <= identity.size else {
                    throw ReallyMeCodecError.dynamicLibraryLoadFailed
                }
                totalRead = nextTotal
                hasher.update(data: chunk[..<bytesRead])
            }
            guard totalRead == identity.size,
                LoadedFileIdentity(fileDescriptor: fileDescriptor) == identity
            else {
                throw ReallyMeCodecError.dynamicLibraryLoadFailed
            }
            return (identity, Array(hasher.finalize()))
        }
    #endif

    #if canImport(Darwin)
        private static func symbolImageIdentity(_ symbol: UnsafeMutableRawPointer) -> LoadedFileIdentity? {
            var info = Dl_info()
            guard dladdr(symbol, &info) != 0, let imagePath = info.dli_fname else {
                return nil
            }
            return LoadedFileIdentity(path: String(cString: imagePath))
        }

        private static func loadedImageIdentity(handle: UnsafeMutableRawPointer) -> LoadedFileIdentity? {
            guard let symbol = dlsym(handle, identitySymbol) else {
                return nil
            }
            return symbolImageIdentity(symbol)
        }

        private static func dyldOverrideCandidates(for resolvedPath: String) -> [String] {
            let environment = ProcessInfo.processInfo.environment
            let url = URL(fileURLWithPath: resolvedPath)
            let leafName = url.lastPathComponent
            var leafNames = [leafName]
            if let rawSuffixes = environment["DYLD_IMAGE_SUFFIX"], !rawSuffixes.isEmpty {
                let stem = url.deletingPathExtension().lastPathComponent
                let ext = url.pathExtension
                for suffix in rawSuffixes.split(separator: ":") where !suffix.isEmpty {
                    let suffixString = String(suffix)
                    leafNames.append(leafName + suffixString)
                    if !ext.isEmpty {
                        leafNames.append(stem + suffixString + "." + ext)
                    }
                }
            }
            var candidates: [String] = []
            let directory = url.deletingLastPathComponent().path
            for name in leafNames.dropFirst() {
                candidates.append((directory as NSString).appendingPathComponent(name))
            }
            if let rootPaths = environment["DYLD_ROOT_PATH"], !rootPaths.isEmpty {
                let relativeResolved =
                    resolvedPath.hasPrefix("/")
                    ? String(resolvedPath.dropFirst())
                    : resolvedPath
                for root in rootPaths.split(separator: ":") where !root.isEmpty {
                    let rootString = String(root)
                    candidates.append((rootString as NSString).appendingPathComponent(relativeResolved))
                    for name in leafNames.dropFirst() {
                        let suffixed = (directory as NSString).appendingPathComponent(name)
                        let relativeSuffixed =
                            suffixed.hasPrefix("/")
                            ? String(suffixed.dropFirst())
                            : suffixed
                        candidates.append((rootString as NSString).appendingPathComponent(relativeSuffixed))
                    }
                }
            }
            if let searchPath = environment["DYLD_LIBRARY_PATH"], !searchPath.isEmpty {
                let currentDirectory = FileManager.default.currentDirectoryPath
                for rawDirectory in searchPath.split(separator: ":", omittingEmptySubsequences: false) {
                    let searchDirectory = rawDirectory.isEmpty ? currentDirectory : String(rawDirectory)
                    for name in leafNames {
                        candidates.append((searchDirectory as NSString).appendingPathComponent(name))
                    }
                }
            }
            return candidates
        }
    #endif

    deinit {
        #if canImport(Darwin)
            dlclose(handle)
        #endif
    }

    func loadFunction<Function>(_ symbol: StaticString, as _: Function.Type) throws(ReallyMeCodecError) -> Function {
        #if canImport(Darwin)
            guard let rawSymbol = dlsym(handle, symbol.description) else {
                throw ReallyMeCodecError.symbolNotFound
            }
            guard Self.symbolImageIdentity(rawSymbol) == requiredIdentity else {
                throw ReallyMeCodecError.dynamicLibraryLoadFailed
            }
            return unsafeBitCast(rawSymbol, to: Function.self)
        #else
            _ = symbol
            throw ReallyMeCodecError.unsupportedPlatform
        #endif
    }
}
