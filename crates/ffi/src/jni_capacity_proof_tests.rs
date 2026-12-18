// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{
    probed_output_capacity, validate_output_copy, CopyFailure, CODEC_BUFFER_TOO_SMALL, CODEC_OK,
    MAX_CODEC_PROTO_MESSAGE_BYTES,
};

#[kani::proof]
fn jni_probe_admits_only_protocol_specific_capacities() {
    let status: i32 = kani::any();
    let produced: usize = kani::any();
    let actual = probed_output_capacity(status, produced);
    let valid = status == CODEC_BUFFER_TOO_SMALL
        && produced != 0
        && produced <= MAX_CODEC_PROTO_MESSAGE_BYTES;
    assert_eq!(actual, valid.then_some(produced));
    kani::cover!(
        status == CODEC_OK && produced == 0,
        "empty protobuf result rejected"
    );
    kani::cover!(
        status == CODEC_BUFFER_TOO_SMALL && produced == MAX_CODEC_PROTO_MESSAGE_BYTES,
        "exact protobuf cap"
    );
    kani::cover!(
        status == CODEC_BUFFER_TOO_SMALL && produced > MAX_CODEC_PROTO_MESSAGE_BYTES,
        "cap exceeded"
    );
}

#[kani::proof]
fn jni_copy_requires_success_and_its_own_exact_length() {
    let capacity: usize = kani::any();
    let status: i32 = kani::any();
    let copied: usize = kani::any();
    kani::assume(capacity > 0);
    let actual = validate_output_copy(status, copied, capacity);
    let expected = match status {
        CODEC_OK if copied == capacity => Ok(()),
        CODEC_OK => Err(CopyFailure::LengthMismatch),
        other => Err(CopyFailure::Status(other)),
    };
    assert_eq!(actual, expected);
    kani::cover!(
        status == CODEC_OK && copied == capacity,
        "successful exact copy"
    );
    kani::cover!(
        status == CODEC_OK && copied == 0,
        "copy did not report any bytes"
    );
    kani::cover!(
        status == CODEC_OK && copied > capacity,
        "copy reported a larger extent"
    );
    kani::cover!(
        status != CODEC_OK && copied == capacity,
        "failure cannot publish output"
    );
}
