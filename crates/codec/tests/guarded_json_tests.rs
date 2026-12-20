// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Admission limits and rejection rules for JSON documents.

#![cfg(feature = "json")]
#![allow(clippy::unwrap_used)]

use codec_proto::generated::proto::reallyme::codec::v1::codec_json_value::Kind;
use std::collections::BTreeMap;

use proptest::collection;
use proptest::prelude::{any, Just, Strategy};
use proptest::{prop_assert_eq, prop_oneof, proptest};
use reallyme_codec::json::{
    decode, CodecErrorReason as R, CodecJsonLimits as Limits, CodecJsonValue as Value,
};

fn reason(input: &[u8], limits: &Limits) -> R {
    decode(input, Some(limits)).unwrap_err().reason()
}

#[test]
fn strings_and_unicode_match_the_standard_parser() {
    for text in [
        r#""""#,
        r#""plain""#,
        r#""a\n\r\t\b\f\/\\\"z""#,
        r#""\u0000""#,
        r#""\uD83D\uDE00""#,
        r#""é/中/😀""#,
    ] {
        assert_eq!(
            scalar_text(text.as_bytes()),
            serde_json::from_str::<String>(text).unwrap()
        );
    }
    for text in [
        r#""\uD800""#,
        r#""\uDC00""#,
        r#""\uD800\u0000""#,
        r#""\uDBFFx""#,
    ] {
        assert_eq!(
            reason(text.as_bytes(), &Limits::default()),
            R::CODEC_ERROR_REASON_CANONICAL_JSON_INVALID_UNICODE
        );
    }
}

#[test]
fn duplicate_names_are_decoded_before_comparison() {
    for text in [
        r#"{"a":1,"a":2}"#,
        r#"{"a":1,"\u0061":2}"#,
        r#"{"nested":[{"x":null,"x":true}]}"#,
    ] {
        assert_eq!(
            reason(text.as_bytes(), &Limits::default()),
            R::CODEC_ERROR_REASON_CANONICAL_JSON_DUPLICATE_PROPERTY
        );
    }
    assert!(decode(r#"{"é":1,"e\u0301":2,"A":3,"a":4}"#.as_bytes(), None).is_ok());
}

#[test]
fn malformed_input_is_rejected_without_backend_diagnostics() {
    for text in [
        "", " ", "{} {}", "[1,]", "{\"a\":}", "[", "\"\\q\"", "01", "+1", "NaN", "truex",
    ] {
        assert!(decode(text.as_bytes(), None).is_err(), "case {text}");
    }
    assert!(decode(&[b'"', 0xff, b'"'], None).is_err());
    assert_eq!(
        reason(b"1e400", &Limits::default()),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_NUMBER_OUT_OF_RANGE
    );
}

#[test]
fn every_resource_budget_has_a_closed_failure() {
    assert_eq!(
        reason(
            b"null",
            &Limits {
                input_bytes: Some(3),
                ..Default::default()
            }
        ),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_INPUT_LIMIT
    );
    assert!(decode(
        b"[]",
        Some(&Limits {
            nesting_depth: Some(1),
            ..Default::default()
        })
    )
    .is_ok());
    assert_eq!(
        reason(
            b"[[]]",
            &Limits {
                nesting_depth: Some(1),
                ..Default::default()
            }
        ),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_DEPTH_LIMIT
    );
    assert_eq!(
        reason(
            b"[0,1]",
            &Limits {
                container_entries: Some(1),
                ..Default::default()
            }
        ),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_ENTRY_LIMIT
    );
    assert_eq!(
        reason(
            br#"{"a":0,"b":1}"#,
            &Limits {
                container_entries: Some(1),
                ..Default::default()
            }
        ),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_ENTRY_LIMIT
    );
    assert_eq!(
        reason(
            b"[null]",
            &Limits {
                nodes: Some(1),
                ..Default::default()
            }
        ),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_NODE_LIMIT
    );
    let emoji = br#""\ud83d\ude00""#;
    assert!(decode(
        emoji,
        Some(&Limits {
            string_bytes: Some(4),
            ..Default::default()
        })
    )
    .is_ok());
    assert_eq!(
        reason(
            emoji,
            &Limits {
                string_bytes: Some(3),
                ..Default::default()
            }
        ),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_STRING_LIMIT
    );
    assert_eq!(
        reason(
            br#"{"ab":"cd"}"#,
            &Limits {
                total_string_bytes: Some(3),
                ..Default::default()
            }
        ),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_TOTAL_STRING_LIMIT
    );
    assert!(decode(
        br#""abc""#,
        Some(&Limits {
            work_bytes: Some(10),
            ..Default::default()
        })
    )
    .is_ok());
    assert_eq!(
        reason(
            br#""abc""#,
            &Limits {
                work_bytes: Some(9),
                ..Default::default()
            }
        ),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_WORK_LIMIT
    );
    for limits in [
        Limits {
            input_bytes: Some(0),
            ..Default::default()
        },
        Limits {
            nesting_depth: Some(65),
            ..Default::default()
        },
        Limits {
            container_entries: Some(65_537),
            ..Default::default()
        },
        Limits {
            nodes: Some(1_048_577),
            ..Default::default()
        },
        Limits {
            string_bytes: Some(16_777_217),
            ..Default::default()
        },
        Limits {
            total_string_bytes: Some(16_777_217),
            ..Default::default()
        },
        Limits {
            work_bytes: Some(1_073_741_825),
            ..Default::default()
        },
    ] {
        assert_eq!(
            reason(b"null", &limits),
            R::CODEC_ERROR_REASON_CANONICAL_JSON_INVALID_LIMITS
        );
    }
}

#[test]
fn large_objects_reach_configured_entry_ceiling_and_still_reject_duplicates() {
    let mut encoded = String::from("{");
    for index in 0..4_096 {
        if index > 0 {
            encoded.push(',');
        }
        encoded.push_str(&format!("\"k{index}\":0"));
    }
    encoded.push('}');
    let limits = Limits {
        container_entries: Some(4_096),
        ..Default::default()
    };
    let decoded = decode(encoded.as_bytes(), Some(&limits)).unwrap();
    let member_count = match decoded.value.as_option().and_then(|v| v.kind.as_ref()) {
        Some(Kind::ObjectValue(object)) => object.members.len(),
        _ => 0,
    };
    assert_eq!(member_count, 4_096);

    let mut duplicate = encoded;
    duplicate.pop();
    duplicate.push_str(r#","\u006b0":1}"#);
    assert_eq!(
        reason(
            duplicate.as_bytes(),
            &Limits {
                container_entries: Some(4_097),
                ..Default::default()
            }
        ),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_DUPLICATE_PROPERTY
    );
}

#[test]
fn escaped_strings_reserve_exact_decoded_capacity() {
    let escaped = format!("\"{}\"", "\\u0041".repeat(4_096));
    let decoded = decode(escaped.as_bytes(), None).unwrap();
    let text = match decoded.value.as_option().and_then(|v| v.kind.as_ref()) {
        Some(Kind::StringValue(text)) => text.as_str(),
        _ => "",
    };
    assert_eq!(text.len(), 4_096);
    assert!(text.bytes().all(|byte| byte == b'A'));
}

#[test]
fn common_prefix_keys_consume_the_validation_work_budget() {
    let entries: BTreeMap<String, u8> = (0..100)
        .map(|index| (format!("{}-{index}", "a".repeat(64)), 1))
        .collect();
    let encoded = serde_json::to_vec(&entries).unwrap();
    assert!(decode(&encoded, None).is_ok());
    let work = u64::try_from(encoded.len().checked_mul(3).unwrap()).unwrap();
    assert_eq!(
        reason(
            &encoded,
            &Limits {
                work_bytes: Some(work),
                ..Default::default()
            }
        ),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_WORK_LIMIT
    );
}

#[test]
fn hard_entry_ceiling_and_deep_nesting_work_budget_are_enforced() {
    // 65,536 array elements hit the exact hard entry ceiling; 65,537 fail closed.
    let mut exact = String::with_capacity(65_536 * 2 + 2);
    exact.push('[');
    for i in 0..65_536_usize {
        if i > 0 {
            exact.push(',');
        }
        exact.push('0');
    }
    exact.push(']');
    let hard_limits = Limits {
        container_entries: Some(65_536),
        nodes: Some(65_537),
        ..Default::default()
    };
    assert!(decode(exact.as_bytes(), Some(&hard_limits)).is_ok());

    let mut over = String::with_capacity(65_537 * 2 + 2);
    over.push('[');
    for i in 0..65_537_usize {
        if i > 0 {
            over.push(',');
        }
        over.push('0');
    }
    over.push(']');
    assert_eq!(
        reason(over.as_bytes(), &hard_limits),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_ENTRY_LIMIT
    );

    // Depth-64 nested object containing a 32 KiB string stays within default work budget
    // when decoded with depth=64, and fails cleanly when work_bytes is tightened below its cost.
    let payload = "a".repeat(32 * 1024);
    let mut deep = format!(r#""{payload}""#);
    for _ in 0..64 {
        deep = format!(r#"{{"k":{deep}}}"#);
    }
    let deep_ok = Limits {
        nesting_depth: Some(64),
        ..Default::default()
    };
    assert!(decode(deep.as_bytes(), Some(&deep_ok)).is_ok());
    let deep_tight_work = Limits {
        nesting_depth: Some(64),
        work_bytes: Some(u64::try_from(deep.len()).unwrap()),
        ..Default::default()
    };
    assert_eq!(
        reason(deep.as_bytes(), &deep_tight_work),
        R::CODEC_ERROR_REASON_CANONICAL_JSON_WORK_LIMIT
    );
}

fn scalar_text(input: &[u8]) -> String {
    let result = decode(input, None).unwrap();
    let kind = result.value.as_option().unwrap().kind.as_ref().unwrap();
    assert!(matches!(kind, Kind::StringValue(_) | Kind::NumberText(_)));
    match kind {
        Kind::StringValue(s) | Kind::NumberText(s) => s.as_str().to_owned(),
        _ => String::new(),
    }
}

#[test]
fn numeric_boundaries_preserve_exact_spelling() {
    for text in [
        "0",
        "-0",
        "1",
        "-1",
        "1.0",
        "1e3",
        "18446744073709551615",
        "18446744073709551616",
        "-9223372036854775808",
        "-9223372036854775809",
        "340282366920938463463374607431768211455",
        "1e-400",
        "1e39",
        "1.000000059604644775390625",
    ] {
        assert_eq!(scalar_text(text.as_bytes()), text);
    }
}

// Compare every node with an independent parser. Never serialize a generated
// document back through the same decoder to establish the expected result.
fn matches_document(value: &Value, expected: &serde_json::Value) -> bool {
    use serde_json::Value as Json;
    match (value.kind.as_ref(), expected) {
        (Some(Kind::NullValue(_)), Json::Null) => true,
        (Some(Kind::BoolValue(v)), Json::Bool(b)) => v == b,
        (Some(Kind::NumberText(n)), Json::Number(number)) => n.as_str() == number.to_string(),
        (Some(Kind::StringValue(s)), Json::String(text)) => s.as_str() == text,
        (Some(Kind::ArrayValue(a)), Json::Array(items)) => {
            a.values.len() == items.len()
                && a.values
                    .iter()
                    .zip(items)
                    .all(|(node, item)| matches_document(node, item))
        }
        (Some(Kind::ObjectValue(o)), Json::Object(items)) => {
            o.members.len() == items.len()
                && o.members.iter().zip(items).all(|(member, (key, item))| {
                    member.name.as_str() == key
                        && member
                            .value
                            .as_option()
                            .is_some_and(|node| matches_document(node, item))
                })
        }
        _ => false,
    }
}

fn json_values() -> impl Strategy<Value = serde_json::Value> {
    let leaf = prop_oneof![
        Just(serde_json::Value::Null),
        any::<bool>().prop_map(serde_json::Value::Bool),
        any::<i64>().prop_map(|v| serde_json::Value::Number(v.into())),
        any::<u64>().prop_map(|v| serde_json::Value::Number(v.into())),
        ".{0,64}".prop_map(serde_json::Value::String)
    ];
    leaf.prop_recursive(5, 128, 8, |inner| {
        prop_oneof![
            collection::vec(inner.clone(), 0..8).prop_map(serde_json::Value::Array),
            collection::btree_map(".{0,24}", inner, 0..8)
                .prop_map(|entries| serde_json::Value::Object(entries.into_iter().collect()))
        ]
    })
}
proptest! {
    #[test]
    fn document_projection_matches_serde(value in json_values()) {
        let encoded = serde_json::to_vec(&value).unwrap();
        let decoded = decode(&encoded, None).unwrap();
        prop_assert_eq!(matches_document(decoded.value.as_option().unwrap(), &value), true);
    }
    #[test]
    fn float_projection_matches_roundtrip_parser(value in any::<f64>().prop_filter("finite", |v| v.is_finite())) {
        let encoded = serde_json::to_vec(&value).unwrap();
        let decoded: f64 = scalar_text(&encoded).parse().unwrap();
        let standard: f64 = serde_json::from_slice(&encoded).unwrap();
        prop_assert_eq!(decoded.to_bits(), standard.to_bits());
    }
    #[test]
    fn float32_projection_matches_roundtrip_parser(value in any::<f32>().prop_filter("finite", |v| v.is_finite())) {
        let encoded = serde_json::to_vec(&value).unwrap();
        let decoded: f32 = scalar_text(&encoded).parse().unwrap();
        let standard: f32 = serde_json::from_slice(&encoded).unwrap();
        prop_assert_eq!(decoded.to_bits(), standard.to_bits());
    }
    #[test]
    fn arbitrary_bytes_never_panic(input in collection::vec(any::<u8>(), 0..1024)) {
        let _result = decode(&input, None);
    }
}
