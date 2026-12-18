// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use codec_jcs::{canonicalize_json_text, JcsError};

#[test]
fn feature_unification_never_emits_feature_dependent_number_bytes() {
    // Confirm that the consumer really enabled arbitrary precision.
    let oversized = "12345678901234567890123";
    let parsed = serde_json::from_str::<serde_json::Number>(oversized);
    assert_eq!(
        parsed.map(|number| number.to_string()).ok().as_deref(),
        Some(oversized)
    );

    for input in [
        r#"{"a":1.5}"#,
        r#"{"a":{"$serde_json::private::Number":"1.5"}}"#,
    ] {
        assert_eq!(canonicalize_json_text(input).as_deref(), Ok(input));
    }
    assert_eq!(
        canonicalize_json_text(r#"{"a":12345678901234567890123}"#),
        Err(JcsError::IntegerOutsideInteroperableRange)
    );
    assert_eq!(
        canonicalize_json_text(r#"{"a":1.5,"a":2}"#),
        Err(JcsError::DuplicateProperty)
    );
}
