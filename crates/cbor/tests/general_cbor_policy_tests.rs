// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Acceptance and limit boundaries of the COSE container preflight.
#![allow(clippy::unwrap_used, reason = "fixed conformance fixtures")]

use codec_cbor::general::{
    encode, frame_exact, validate_exact, validate_prefix, CborError, ErrorReason, Float, Item,
    LengthPolicy, Limits, MapEntry, MapKeyEquality, MapOrdering, NanPolicy, Profile, ValueRef,
};

fn cose() -> Profile {
    Profile::preferred()
        .with_map_key_equality(MapKeyEquality::EncodedScalars)
        .unwrap()
        .with_nan_policy(NanPolicy::Binary16Only)
        .unwrap()
}

fn assert_reason<T>(result: Result<T, CborError>, reason: ErrorReason) {
    assert_eq!(result.err().map(CborError::reason), Some(reason));
}

#[test]
fn binary16_signed_zero_keys_follow_selected_equality() {
    let preferred = Profile::preferred();
    let encoded_scalars = cose();
    for first in [0x0000_u16, 0x8000] {
        for second in [0x0000_u16, 0x8000] {
            assert_binary16_map_policy(first, second, preferred, true);
            assert_binary16_map_policy(first, second, encoded_scalars, first == second);
        }
    }
}

#[test]
fn binary16_nan_keys_follow_selected_equality() {
    const NAN_BITS: [u16; 3] = [0x7e01, 0xfe01, 0x7e02];
    // The first two encodings share a significand despite opposite signs.
    const BASIC_DUPLICATES: [[bool; 3]; 3] = [
        [true, true, false],
        [true, true, false],
        [false, false, true],
    ];
    let preferred = Profile::preferred();
    let encoded_scalars = cose();
    for (first_index, first) in NAN_BITS.into_iter().enumerate() {
        for (second_index, second) in NAN_BITS.into_iter().enumerate() {
            assert_binary16_map_policy(
                first,
                second,
                preferred,
                BASIC_DUPLICATES[first_index][second_index],
            );
            assert_binary16_map_policy(first, second, encoded_scalars, first_index == second_index);
        }
    }
}

#[test]
fn mixed_width_nan_keys_follow_received_and_preferred_admission() {
    const HALF: [u8; 3] = [0xf9, 0x7e, 0x01];
    const EXACT_WIDENING: [u8; 5] = [0xfa, 0x7f, 0xc0, 0x20, 0x00];
    const EXTRA_FRACTION_BIT: [u8; 5] = [0xfa, 0x7f, 0xc0, 0x20, 0x01];
    const WIRE_LENGTH: usize = 11;

    let limits = Limits::default();
    let received = Profile::received();
    let preferred = Profile::preferred();
    let encoded_scalars = cose();
    for (wide, equivalent) in [(EXACT_WIDENING, true), (EXTRA_FRACTION_BIT, false)] {
        for [first, second] in [
            [HALF.as_slice(), wide.as_slice()],
            [wide.as_slice(), HALF.as_slice()],
        ] {
            let mut wire = Vec::with_capacity(WIRE_LENGTH);
            wire.push(0xa2);
            wire.extend_from_slice(first);
            wire.push(1);
            wire.extend_from_slice(second);
            wire.push(2);
            assert_eq!(wire.len(), WIRE_LENGTH);

            let received_item = validate_exact(&wire, received, limits);
            let preferred_item = validate_exact(&wire, preferred, limits);
            if equivalent {
                assert_reason(received_item, ErrorReason::DuplicateMapKey);
                assert_reason(preferred_item, ErrorReason::NonPreferredFloat);
            } else {
                assert_float_map_round_trip(
                    &wire,
                    [first, second],
                    &received_item.unwrap(),
                    received,
                );
                assert_float_map_round_trip(
                    &wire,
                    [first, second],
                    &preferred_item.unwrap(),
                    preferred,
                );
            }
            assert_reason(
                validate_exact(&wire, encoded_scalars, limits),
                ErrorReason::NonPreferredFloat,
            );
        }
    }
}

fn assert_binary16_map_policy(first: u16, second: u16, profile: Profile, duplicate: bool) {
    let limits = Limits::default();
    let wire = binary16_map(first, second);
    let first_key = Float::binary16(first);
    let second_key = Float::binary16(second);
    let entries = [
        MapEntry::new(ValueRef::Float(&first_key), ValueRef::Unsigned(1)),
        MapEntry::new(ValueRef::Float(&second_key), ValueRef::Unsigned(2)),
    ];
    let validated = validate_exact(&wire, profile, limits);
    let encoded = encode(&ValueRef::Map(&entries), profile, limits);
    if duplicate {
        assert_reason(validated, ErrorReason::DuplicateMapKey);
        assert_reason(encoded, ErrorReason::DuplicateMapKey);
        return;
    }

    assert_float_map_round_trip(
        &wire,
        [&wire[1..4], &wire[5..8]],
        &validated.unwrap(),
        profile,
    );
    assert_eq!(encoded.unwrap().as_bytes(), wire);
}

fn assert_float_map_round_trip(wire: &[u8], keys: [&[u8]; 2], item: &Item<'_>, profile: Profile) {
    assert_eq!(item.frame().received_bytes(), wire);
    assert!(core::ptr::eq(item.frame().received_bytes(), wire));
    let children = item
        .children()
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    assert_eq!(children.len(), 4);
    assert_eq!(children[0].frame().received_bytes(), keys[0]);
    assert_eq!(children[2].frame().received_bytes(), keys[1]);

    // Rebuild the entries from the validated children to observe any change
    // to a NaN's decoded bits or its association with the corresponding value.
    let first_key = children[0].frame().float().unwrap();
    let second_key = children[2].frame().float().unwrap();
    let first_value = children[1].frame().integer().unwrap().argument();
    let second_value = children[3].frame().integer().unwrap().argument();
    assert_eq!((first_value, second_value), (1, 2));
    let decoded_entries = [
        MapEntry::new(ValueRef::Float(&first_key), ValueRef::Unsigned(first_value)),
        MapEntry::new(
            ValueRef::Float(&second_key),
            ValueRef::Unsigned(second_value),
        ),
    ];
    let reencoded = encode(&ValueRef::Map(&decoded_entries), profile, Limits::default()).unwrap();
    assert_eq!(reencoded.as_bytes(), wire);
}

#[test]
fn encoded_scalar_duplicate_precedes_a_truncated_second_value() {
    for first in [0x0000_u16, 0x8000] {
        for second in [0x0000_u16, 0x8000] {
            let mut wire = binary16_map(first, second);
            // An extended simple-value head requires an argument byte.
            wire[8] = 0xf8;
            assert_reason(
                validate_exact(&wire, Profile::preferred(), Limits::default()),
                ErrorReason::Truncated,
            );
            let expected = if first == second {
                ErrorReason::DuplicateMapKey
            } else {
                ErrorReason::Truncated
            };
            assert_reason(validate_exact(&wire, cose(), Limits::default()), expected);
        }
    }
}

fn binary16_map(first: u16, second: u16) -> [u8; 9] {
    let [first_high, first_low] = first.to_be_bytes();
    let [second_high, second_low] = second.to_be_bytes();
    [
        0xa2,
        0xf9,
        first_high,
        first_low,
        1,
        0xf9,
        second_high,
        second_low,
        2,
    ]
}

#[test]
fn signed_zeros_and_nan_signs_are_distinct_under_cose_recursively() {
    for map in [
        &[0xa2, 0xf9, 0, 0, 1, 0xf9, 0x80, 0, 2][..],
        &[
            0xa2, 0x81, 0xd2, 0xf9, 0, 0, 1, 0x81, 0xd2, 0xf9, 0x80, 0, 2,
        ],
        &[0xa2, 0xa1, 0, 0xf9, 0, 0, 1, 0xa1, 0, 0xf9, 0x80, 0, 2],
        &[0xa2, 0xf9, 0x7e, 1, 1, 0xf9, 0xfe, 1, 2],
    ] {
        let limits = Limits::default();
        let borrowed = validate_exact(map, cose(), limits).unwrap();
        assert_eq!(borrowed.frame().received_bytes().as_ptr(), map.as_ptr());
        assert_eq!(borrowed.frame().received_bytes(), map);
        assert_eq!(
            borrowed.profile().map_key_equality(),
            Some(MapKeyEquality::EncodedScalars)
        );
        assert_reason(
            validate_exact(map, Profile::preferred(), limits),
            ErrorReason::DuplicateMapKey,
        );
    }
    let unsorted = [0xa2, 2, 0, 1, 0, 0xf6];
    let (item, rest) = validate_prefix(&unsorted, cose(), Limits::default()).unwrap();
    assert_eq!(item.frame().received_bytes(), &unsorted[..5]);
    assert_eq!(rest, [0xf6]);
    assert_reason(
        validate_exact(&unsorted, cose(), Limits::default()),
        ErrorReason::TrailingData,
    );
}

#[test]
fn duplicate_keys_and_structural_errors_keep_their_preflight_order() {
    for duplicate in [
        &[0xa2, 0x01, 0x00, 0x01][..], // the duplicate precedes a missing value
        &[0xa2, 0xf9, 0x80, 0, 0, 0xf9, 0x80, 0, 0],
        &[0xa2, 0xa2, 0x01, 0, 0x02, 1, 0, 0xa2, 0x02, 1, 0x01, 0, 0],
    ] {
        assert_reason(
            validate_exact(duplicate, cose(), Limits::default()),
            ErrorReason::DuplicateMapKey,
        );
    }
    for (bytes, reason) in [
        (&[0x18, 0][..], ErrorReason::NonPreferredArgument),
        (&[0x9f, 0xff], ErrorReason::IndefiniteNotAllowed),
        (&[0xff], ErrorReason::IndefiniteNotAllowed),
        (&[0xf8, 31], ErrorReason::InvalidSimpleValue),
        (&[0x61, 0xff], ErrorReason::InvalidUtf8),
        (&[0x81, 0x18], ErrorReason::Truncated),
    ] {
        assert_reason(validate_exact(bytes, cose(), Limits::default()), reason);
    }
}

#[test]
fn preferred_floats_match_cose_nan_and_width_rules() {
    let limits = Limits::default();
    for value in [
        &[0xfa, 0x7f, 0xc0, 0, 1][..],
        &[0xfb, 0xff, 0xf8, 0, 0, 0, 0, 0, 1],
    ] {
        assert!(validate_exact(value, Profile::preferred(), limits).is_ok());
        assert_reason(
            validate_exact(value, cose(), limits),
            ErrorReason::NonPreferredFloat,
        );
        let frame = frame_exact(value, limits, LengthPolicy::DefiniteOnly).unwrap();
        assert_reason(
            encode(&ValueRef::Received(&frame), cose(), limits),
            ErrorReason::NonPreferredFloat,
        );
    }
    for value in [[0xf9, 0x7c, 1], [0xf9, 0xfe, 1], [0xf9, 0x7c, 0]] {
        assert!(validate_exact(&value, cose(), limits).is_ok());
    }
    assert_reason(
        encode(
            &ValueRef::Float(&Float::binary32(0x7fc0_0000)),
            cose(),
            limits,
        ),
        ErrorReason::NonPreferredFloat,
    );
    assert_reason(
        validate_exact(&[0xfa, 0x3f, 0x80, 0, 0], cose(), limits),
        ErrorReason::NonPreferredFloat,
    );
    assert!(validate_exact(&[0xfa, 0x3f, 0x80, 0, 1], cose(), limits).is_ok());
    assert_reason(
        Profile::received().with_nan_policy(NanPolicy::CODEC_GENERAL_CBOR_NAN_POLICY_UNSPECIFIED),
        ErrorReason::UnsupportedPolicy,
    );
}

#[test]
fn nan_width_and_scalar_key_equality_can_be_selected_independently() {
    let limits = Limits::default();
    let encoded = Profile::received()
        .with_map_key_equality(MapKeyEquality::EncodedScalars)
        .unwrap();
    let nan = Profile::received()
        .with_nan_policy(NanPolicy::Binary16Only)
        .unwrap();
    let zeros = [0xa2, 0xf9, 0, 0, 1, 0xf9, 0x80, 0, 2];
    let wide_nan = [0xfa, 0x7f, 0xc0, 0, 1];
    assert!(validate_exact(&zeros, encoded, limits).is_ok());
    assert!(validate_exact(&wide_nan, encoded, limits).is_ok());
    assert_reason(
        validate_exact(&zeros, nan, limits),
        ErrorReason::DuplicateMapKey,
    );
    assert_reason(
        validate_exact(&wide_nan, nan, limits),
        ErrorReason::NonPreferredFloat,
    );
    assert!(validate_exact(&[0xa2, 0, 0, 0x18, 0, 0], encoded, limits).is_ok());
    assert_reason(
        validate_exact(
            &[0xa2, 2, 0, 1, 0],
            encoded.with_map_ordering(MapOrdering::Bytewise),
            limits,
        ),
        ErrorReason::MapKeyOrder,
    );

    // Compound framing is ignored even when one side uses indefinite length.
    for duplicate in [
        &[0xa2, 0x81, 1, 0, 0x9f, 1, 0xff, 0][..],
        &[0xa2, 0xa1, 1, 2, 0, 0xbf, 1, 2, 0xff, 0],
        &[0xa2, 0xc0, 1, 0, 0xd8, 0, 1, 0],
    ] {
        assert_reason(
            validate_exact(duplicate, encoded, limits),
            ErrorReason::DuplicateMapKey,
        );
    }
    assert!(validate_exact(&[0xa2, 0xbf, 0xff, 0, 0xa1, 1, 2, 0], encoded, limits).is_ok());
}

#[test]
fn cose_depth_nodes_entries_and_input_are_bounded() {
    let limits = Limits::default()
        .with_depth(32)
        .unwrap()
        .with_entries(1_024)
        .unwrap();
    let mut nested = vec![0xc0; 32];
    nested.push(0x80); // An empty container is itself a node at depth 32.
    assert!(validate_exact(&nested, cose(), limits).is_ok());
    nested[32] = 0x81;
    nested.push(0);
    assert_reason(
        validate_exact(&nested, cose(), limits),
        ErrorReason::DepthLimit,
    );

    let mut entries = vec![0x99, 0x04, 0];
    entries.resize(1_027, 0);
    assert!(validate_exact(&entries, cose(), limits).is_ok());
    entries[2] = 1;
    entries.push(0);
    assert_reason(
        validate_exact(&entries, cose(), limits),
        ErrorReason::EntryLimit,
    );

    let full_array = [&[0x99, 0x04, 0][..], &[0; 1_024]].concat();
    let mut nodes = vec![0x98, 64];
    for _ in 0..63 {
        nodes.extend_from_slice(&full_array);
    }
    nodes.extend_from_slice(&[0x99, 0x03, 0xbf]); // 959 children plus 64 array nodes and the root
    nodes.extend_from_slice(&[0; 959]);
    assert!(validate_exact(&nodes, cose(), limits).is_ok());
    let last_count = nodes.len().checked_sub(960).unwrap();
    nodes[last_count] = 0xc0;
    nodes.push(0);
    assert_reason(
        validate_exact(&nodes, cose(), limits),
        ErrorReason::NodeLimit,
    );

    let mut input = vec![0x5a, 0, 0x0f, 0xff, 0xfb];
    input.resize(1_048_576, 0);
    assert!(validate_exact(&input, cose(), limits).is_ok());
    input.push(0);
    assert_reason(
        validate_exact(&input, cose(), limits),
        ErrorReason::InputLimit,
    );
    assert_reason(
        validate_exact(&[0x81, 0], cose(), limits.with_nodes(1).unwrap()),
        ErrorReason::NodeLimit,
    );
}

#[test]
fn encoded_key_profile_encodes_the_same_depth_boundary_it_validates() {
    let profile = cose();
    let limits = Limits::default().with_depth(0).unwrap();
    let empty_array = [0x80];
    let frame = frame_exact(&empty_array, Limits::default(), LengthPolicy::DefiniteOnly).unwrap();
    for (value, expected) in [
        (ValueRef::Array(&[]), [0x80]),
        (ValueRef::Map(&[]), [0xa0]),
        (ValueRef::Received(&frame), [0x80]),
    ] {
        let output = encode(&value, profile, limits).unwrap();
        assert_eq!(output.as_bytes(), expected);
        validate_exact(output.as_bytes(), profile, limits).unwrap();
    }
    assert_reason(
        encode(&ValueRef::Array(&[ValueRef::Null]), profile, limits),
        ErrorReason::DepthLimit,
    );
    let frame = frame_exact(&[0x81, 0xf6], Limits::default(), LengthPolicy::DefiniteOnly).unwrap();
    assert_reason(
        encode(&ValueRef::Received(&frame), profile, limits),
        ErrorReason::DepthLimit,
    );
}

#[test]
fn oversized_string_declarations_have_architecture_independent_reasons() {
    let limits = Limits::default();
    for prefix in [0x5b, 0x7b] {
        let mut string = [prefix, 0, 0, 0, 1, 0, 0, 0, 0]; // 2^32 bytes
        assert_reason(
            validate_exact(&string, cose(), limits),
            ErrorReason::Truncated,
        );
        string[1..].fill(0xff); // The CBOR length plus its header overflows u64.
        assert_reason(
            validate_exact(&string, cose(), limits),
            ErrorReason::InputLimit,
        );
    }
}

#[test]
fn cose_has_independent_scan_and_comparison_budgets() {
    // Large values must not be rescanned when comparing later map keys.
    let mut large_value_map = vec![0xb8, 0xf8, 0, 0x84];
    for _ in 0..4 {
        large_value_map.extend_from_slice(&[0x99, 0x04, 0]);
        large_value_map.extend_from_slice(&[0; 1_024]);
    }
    for key in 1_u8..248 {
        if key <= 23 {
            large_value_map.push(key);
        } else {
            large_value_map.extend_from_slice(&[0x18, key]);
        }
        large_value_map.push(0);
    }
    assert!(validate_exact(&large_value_map, cose(), Limits::default()).is_ok());

    // Large compound keys still consume the scan-node budget during pairwise
    // key comparison so adversarial compound keys remain strictly bounded.
    let mut compound_keys = vec![0xb8, 0xf8, 0x84];
    for _ in 0..4 {
        compound_keys.extend_from_slice(&[0x99, 0x04, 0]);
        compound_keys.extend_from_slice(&[0; 1_024]);
    }
    compound_keys.push(0);
    for key in 1_u8..248 {
        if key <= 23 {
            compound_keys.push(key);
        } else {
            compound_keys.extend_from_slice(&[0x18, key]);
        }
        compound_keys.push(0);
    }
    assert_reason(
        validate_exact(&compound_keys, cose(), Limits::default()),
        ErrorReason::WorkLimit,
    );

    // Truncated nested items report Truncated rather than EmptyInput.
    for truncated in [&[0xc0][..], &[0xa1, 0x01][..], &[0xa1][..]] {
        assert_reason(
            validate_exact(truncated, cose(), Limits::default()),
            ErrorReason::Truncated,
        );
    }

    // Three pair comparisons between 180,000-byte keys exceed the
    // comparison-byte ceiling while remaining within the input limit.
    let mut comparisons = vec![0xa2];
    for key in 0..2 {
        comparisons.extend_from_slice(&[0x5a, 0, 0x02, 0xbf, 0x20]);
        comparisons.extend_from_slice(&vec![key; 180_000]);
        comparisons.push(0);
    }
    assert!(validate_exact(&comparisons, cose(), Limits::default()).is_ok());
    comparisons[0] = 0xa3;
    comparisons.extend_from_slice(&[0x5a, 0, 0x02, 0xbf, 0x20]);
    comparisons.extend_from_slice(&vec![2; 180_000]);
    comparisons.push(0);
    assert_reason(
        validate_exact(&comparisons, cose(), Limits::default()),
        ErrorReason::WorkLimit,
    );
    assert_reason(
        validate_exact(&[0], cose(), Limits::default().with_work(1).unwrap()),
        ErrorReason::WorkLimit,
    );
}
