// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{
    Preflight, MAX_DETERMINISTIC_CBOR_AGGREGATE_BYTE_STRING_BYTES,
    MAX_DETERMINISTIC_CBOR_AGGREGATE_TEXT_BYTES, MAX_DETERMINISTIC_CBOR_OUTPUT_LEN,
};
use crate::DeterministicCborError;

#[test]
fn each_preflight_byte_budget_accepts_its_exact_limit() {
    // Exercise each guard independently. A complete CBOR tree can hit
    // another budget first because headers add output bytes, which would
    // hide a one-step regression in these individual accounting guards.
    let mut stats = Preflight {
        encoded_len: MAX_DETERMINISTIC_CBOR_OUTPUT_LEN,
        ..Preflight::default()
    };
    assert!(stats.ensure_limits().is_ok());
    stats.encoded_len += 1;
    assert_eq!(
        stats.ensure_limits(),
        Err(DeterministicCborError::OutputTooLarge)
    );

    let mut stats = Preflight {
        aggregate_text_bytes: MAX_DETERMINISTIC_CBOR_AGGREGATE_TEXT_BYTES,
        ..Preflight::default()
    };
    assert!(stats.ensure_limits().is_ok());
    stats.aggregate_text_bytes += 1;
    assert_eq!(
        stats.ensure_limits(),
        Err(DeterministicCborError::AggregateTextBytesExceeded)
    );

    let mut stats = Preflight {
        aggregate_byte_string_bytes: MAX_DETERMINISTIC_CBOR_AGGREGATE_BYTE_STRING_BYTES,
        ..Preflight::default()
    };
    assert!(stats.ensure_limits().is_ok());
    stats.aggregate_byte_string_bytes += 1;
    assert_eq!(
        stats.ensure_limits(),
        Err(DeterministicCborError::AggregateByteStringBytesExceeded)
    );
}

#[test]
#[allow(clippy::unwrap_used)]
fn zero_alloc_key_order_matches_encoded_key_order_across_all_boundaries() {
    use super::{compare_encoded_keys, encode_deterministic_cbor, encode_key};
    use crate::order_deterministic_keys::compare_map_keys;
    use crate::{
        DeterministicCborInteger, DeterministicCborMapEntry, DeterministicCborMapKey,
        DeterministicCborValue,
    };

    let keys = vec![
        DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(0)),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(23)),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(24)),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(255)),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(256)),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(65_535)),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(65_536)),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(u64::from(u32::MAX))),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(
            u64::from(u32::MAX) + 1,
        )),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(u64::MAX)),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::negative(-1).unwrap()),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::negative(-24).unwrap()),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::negative(-25).unwrap()),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::negative(-256).unwrap()),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::negative(-257).unwrap()),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::negative(-65_536).unwrap()),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::negative(-65_537).unwrap()),
        DeterministicCborMapKey::Integer(DeterministicCborInteger::negative(i64::MIN).unwrap()),
        DeterministicCborMapKey::text(String::new()),
        DeterministicCborMapKey::text(String::from("a")),
        DeterministicCborMapKey::text(String::from("z")),
        DeterministicCborMapKey::text(String::from("aa")),
        DeterministicCborMapKey::text("x".repeat(23)),
        DeterministicCborMapKey::text("x".repeat(24)),
        DeterministicCborMapKey::text("y".repeat(255)),
        DeterministicCborMapKey::text("y".repeat(256)),
        DeterministicCborMapKey::text(String::from("\u{00e9}")),
        DeterministicCborMapKey::text(String::from("e\u{0301}")),
    ];

    let mut encoded = Vec::with_capacity(keys.len());
    for key in &keys {
        let mut buf = Vec::new();
        encode_key(key, &mut buf).unwrap();
        encoded.push(buf);
    }

    for i in 0..keys.len() {
        for j in 0..keys.len() {
            assert_eq!(
                compare_map_keys(&keys[i], &keys[j]).unwrap(),
                compare_encoded_keys(&encoded[i], &encoded[j]),
                "order mismatch for key indices ({i}, {j})"
            );
        }
    }

    // Verify sorted fast path and unsorted fallback emit byte-identical CBOR.
    let mut sorted_indices: Vec<usize> = (0..keys.len()).collect();
    sorted_indices.sort_by(|&a, &b| compare_encoded_keys(&encoded[a], &encoded[b]));
    let build_map = |order: &[usize]| {
        DeterministicCborValue::Map(
            order
                .iter()
                .map(|&idx| {
                    let key = match &keys[idx] {
                        DeterministicCborMapKey::Integer(DeterministicCborInteger::Unsigned(v)) => {
                            DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(*v))
                        }
                        DeterministicCborMapKey::Integer(DeterministicCborInteger::Negative(v)) => {
                            DeterministicCborMapKey::Integer(
                                DeterministicCborInteger::negative(v.value()).unwrap(),
                            )
                        }
                        DeterministicCborMapKey::Text(t) => {
                            DeterministicCborMapKey::text(t.clone())
                        }
                    };
                    DeterministicCborMapEntry::new(key, DeterministicCborValue::Bool(idx % 2 == 0))
                })
                .collect(),
        )
    };
    let reversed_indices: Vec<usize> = sorted_indices.iter().copied().rev().collect();
    let from_sorted = encode_deterministic_cbor(&build_map(&sorted_indices)).unwrap();
    let from_unsorted = encode_deterministic_cbor(&build_map(&reversed_indices)).unwrap();
    assert_eq!(from_sorted.as_slice(), from_unsorted.as_slice());
}
