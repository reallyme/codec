// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

// The release test supplies these from Cargo's selected package metadata.
// Require definitions at compile time so callers cannot omit version checking.
#if !defined(CODEC_PACKAGE_VERSION_MAJOR) || !defined(CODEC_PACKAGE_VERSION_MINOR) || \
    !defined(CODEC_PACKAGE_VERSION_PATCH)
#error "release FFI package version definitions are required"
#endif

extern uint32_t rm_codec_abi_version(void);
extern uint32_t rm_codec_package_version_major(void);
extern uint32_t rm_codec_package_version_minor(void);
extern uint32_t rm_codec_package_version_patch(void);
extern size_t rm_codec_max_ffi_output_bytes(void);
extern int32_t rm_codec_process_operation(const uint8_t *request, size_t request_len,
                                          uint8_t *output, size_t output_len, size_t *len_out);

enum {
    CODEC_ABI_VERSION = 7,
    CODEC_OK = 0,
    CODEC_INVALID_ARGUMENT = -1,
    CODEC_BUFFER_TOO_SMALL = -5,
};

int main(void) {
    // Independent binary vectors: operation tag 8000, bytes field 1,
    // and a response containing result field 1 and the same operation tag.
    static const uint8_t input[] = {0x82, 0xf4, 0x03, 5, 10, 3, 1, 2, 3};
    static const uint8_t expected[] = {10, 10, 0x82, 0xf4, 0x03, 6, 10, 4, 'A', 'Q', 'I', 'D'};
    uint8_t output[sizeof(expected)] = {0};
    size_t produced = 0;

    if (rm_codec_abi_version() != CODEC_ABI_VERSION) {
        fputs("release FFI ABI version mismatch\n", stderr);
        return 1;
    }
    if (rm_codec_package_version_major() != CODEC_PACKAGE_VERSION_MAJOR ||
        rm_codec_package_version_minor() != CODEC_PACKAGE_VERSION_MINOR ||
        rm_codec_package_version_patch() != CODEC_PACKAGE_VERSION_PATCH) {
        fputs("release FFI package version mismatch\n", stderr);
        return 1;
    }
    if (rm_codec_max_ffi_output_bytes() < sizeof(output)) {
        fputs("release FFI output capacity mismatch\n", stderr);
        return 1;
    }
    if (rm_codec_process_operation(input, sizeof(input), output, 2, &produced) != CODEC_BUFFER_TOO_SMALL ||
        produced != sizeof(expected)) {
        return 2;
    }
    if (rm_codec_process_operation(input, sizeof(input), output, sizeof(output), &produced) != CODEC_OK ||
        produced != sizeof(expected) || memcmp(output, expected, sizeof(expected)) != 0) {
        return 3;
    }
    if (rm_codec_process_operation(NULL, sizeof(input), output, sizeof(output), &produced) != CODEC_INVALID_ARGUMENT) {
        return 4;
    }
    return 0;
}
