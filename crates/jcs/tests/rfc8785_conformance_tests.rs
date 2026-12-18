// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! RFC 8785 conformance for the two areas where a naive canonicalizer
//! silently diverges and breaks cross-implementation signatures: object
//! member ordering by UTF-16 code unit (§3.2.3) and ECMAScript number
//! serialization (§3.2.2.3), within ReallyMe's stricter interoperable-integer
//! policy.

#![allow(missing_docs)]
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use codec_jcs::{canonicalize_json_text, JcsError};
use serde_json::json;

#[test]
fn number_serialization_matches_ecmascript() {
    // Each pair is (input, RFC 8785 / ES6 `Number.prototype.toString`).
    // The tiny-magnitude cases are where plain `ryu`/serde diverge from ES6
    // while still remaining inside ReallyMe's interoperable-integer policy.
    let cases: &[(f64, &str)] = &[
        (0.0, "0"),
        (-0.0, "0"),
        (1.0, "1"),
        (100.0, "100"),
        (1.5, "1.5"),
        (-1.5, "-1.5"),
        (1e-7, "1e-7"),
        (1000000.0, "1000000"),
        (123456789.0, "123456789"),
    ];
    for (input, expected) in cases {
        let actual =
            canonicalize_json_text(&json!(input).to_string()).expect("finite number canonicalizes");
        assert!(
            actual == *expected,
            "number serialization differs from the expected vector"
        );
    }
}

#[test]
fn rfc8785_appendix_numbers_parse_with_roundtrip_precision() {
    let value: serde_json::Value =
        serde_json::from_str("333333333.33333329").expect("appendix number is valid JSON");

    assert_eq!(
        canonicalize_json_text(&value.to_string()).unwrap(),
        "333333333.3333333"
    );
}

#[test]
fn interoperable_integers_are_emitted_verbatim() {
    assert_eq!(canonicalize_json_text(&json!(0).to_string()).unwrap(), "0");
    assert_eq!(
        canonicalize_json_text(&json!(9_007_199_254_740_991_i64).to_string()).unwrap(),
        "9007199254740991"
    );
    assert_eq!(
        canonicalize_json_text(&json!(-9_007_199_254_740_991_i64).to_string()).unwrap(),
        "-9007199254740991"
    );
}

#[test]
fn non_interoperable_integers_are_rejected() {
    assert_eq!(
        canonicalize_json_text(&json!(9_007_199_254_740_992_u64).to_string()),
        Err(JcsError::IntegerOutsideInteroperableRange)
    );
    assert_eq!(
        canonicalize_json_text(&json!(-9_007_199_254_740_992_i64).to_string()),
        Err(JcsError::IntegerOutsideInteroperableRange)
    );
    assert_eq!(
        canonicalize_json_text("18446744073709551615"),
        Err(JcsError::IntegerOutsideInteroperableRange)
    );
    assert_eq!(
        canonicalize_json_text("1e19"),
        Err(JcsError::IntegerOutsideInteroperableRange)
    );
    assert_eq!(
        canonicalize_json_text("9007199254740992.0"),
        Err(JcsError::IntegerOutsideInteroperableRange)
    );
}

#[test]
fn large_ecmascript_number_examples_are_rejected_by_local_profile() {
    // RFC 8785 would serialize these values, but this codec deliberately
    // rejects integer-valued binary64 numbers outside I-JSON's interoperable
    // integer range. Keep representative values explicit so this deviation is
    // visible when reviewing a profile change.
    for source in ["1e20", "1e21", "1e23", r#"{"y":1e21}"#] {
        assert_eq!(
            canonicalize_json_text(source),
            Err(JcsError::IntegerOutsideInteroperableRange),
            "source {source}"
        );
    }
}

#[test]
fn non_integer_binary64_number_tokens_follow_ecmascript_rounding() {
    assert_eq!(
        canonicalize_json_text("333333333.33333329").unwrap(),
        "333333333.3333333"
    );
}

#[test]
fn object_keys_sorted_by_utf16_code_unit() {
    // A supplementary-plane key (U+1F600, "😀", UTF-16 surrogate pair
    // starting 0xD83D) must sort BEFORE a BMP key in 0xE000–0xFFFF
    // (U+FB00, "ﬀ") under UTF-16 ordering, even though its Unicode scalar
    // value is larger. A code-point / UTF-8 sort would order them the
    // other way and produce non-canonical output.
    let value = json!({
        "\u{FB00}": 1,
        "\u{1F600}": 2,
    });
    let canonical = canonicalize_json_text(&value.to_string()).unwrap();
    let emoji_at = canonical.find('\u{1F600}').expect("emoji key present");
    let bmp_at = canonical.find('\u{FB00}').expect("bmp key present");
    assert!(
        emoji_at < bmp_at,
        "UTF-16 order must place the supplementary-plane key first"
    );
}

#[test]
fn ascii_keys_sorted_lexicographically() {
    let value = json!({ "b": 1, "a": 2, "c": 3, "A": 4 });
    // Uppercase 'A' (0x41) sorts before lowercase letters (0x61+).
    assert_eq!(
        canonicalize_json_text(&value.to_string()).unwrap(),
        r#"{"A":4,"a":2,"b":1,"c":3}"#
    );
}

#[test]
fn nested_structure_is_fully_canonicalized() {
    let value = json!({
        "z": [3, 2, 1],
        "a": { "y": 1e-7, "x": 42 },
    });
    assert_eq!(
        canonicalize_json_text(&value.to_string()).unwrap(),
        r#"{"a":{"x":42,"y":1e-7},"z":[3,2,1]}"#
    );
}

#[test]
fn non_finite_numbers_rejected() {
    // Non-JSON tokens fail syntax validation; overflowing finite-syntax
    // JSON numbers report NonFiniteNumber.
    for source in ["NaN", "Infinity", "-Infinity"] {
        assert_eq!(canonicalize_json_text(source), Err(JcsError::InvalidJson));
    }
    for source in ["1e400", "-1e400"] {
        assert_eq!(
            canonicalize_json_text(source),
            Err(JcsError::NonFiniteNumber)
        );
    }
}
