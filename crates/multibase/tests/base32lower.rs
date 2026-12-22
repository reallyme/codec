// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Canonical encodings and adversarial input for lowercase multibase.

use codec_multibase::{bytes_to_multibase_base32lower, multibase_to_bytes, MultibaseError};

#[test]
fn rfc4648_unpadded_vectors_include_the_multibase_prefix() -> Result<(), MultibaseError> {
    for (plain, encoded) in [
        ("", "b"),
        ("f", "bmy"),
        ("fo", "bmzxq"),
        ("foo", "bmzxw6"),
        ("foob", "bmzxw6yq"),
        ("fooba", "bmzxw6ytb"),
        ("foobar", "bmzxw6ytboi"),
    ] {
        assert_eq!(bytes_to_multibase_base32lower(plain.as_bytes()), encoded);
        assert_eq!(multibase_to_bytes(encoded)?, plain.as_bytes());
    }
    Ok(())
}

#[test]
fn rejects_case_whitespace_unicode_padding_and_impossible_lengths() {
    for invalid in [
        "bMY",
        "bmY",
        "bmy======",
        "bmy=",
        "bmy ",
        "bm y",
        "bmy\n",
        "bmy\0",
        "bmÿ",
        "b0a",
        "ba1",
        "ba8",
        "ba9",
        "ba",
        "baaa",
        "baaaaaa",
        "b////////",
    ] {
        assert!(matches!(
            multibase_to_bytes(invalid),
            Err(MultibaseError::Base32Lower)
        ));
    }
    assert!(matches!(
        multibase_to_bytes("BMY"),
        Err(MultibaseError::UnsupportedPrefix)
    ));
}

#[test]
fn every_nonzero_tail_is_rejected_for_each_partial_quantum() -> Result<(), MultibaseError> {
    // Test all final symbols, including aliases of otherwise valid DID and CID values.
    for (len, unused) in [(1, 2), (2, 4), (3, 1), (4, 3), (66, 2), (68, 1)] {
        let mut encoded = bytes_to_multibase_base32lower(&vec![0; len]);
        assert_eq!(encoded.pop(), Some('a'));
        for (value, symbol) in "abcdefghijklmnopqrstuvwxyz234567".chars().enumerate() {
            let candidate = format!("{encoded}{symbol}");
            if value % (1 << unused) == 0 {
                let bytes = multibase_to_bytes(&candidate)?;
                assert_eq!(bytes.len(), len);
                assert_eq!(bytes_to_multibase_base32lower(&bytes), candidate);
            } else {
                assert!(matches!(
                    multibase_to_bytes(&candidate),
                    Err(MultibaseError::Base32Lower)
                ));
            }
        }
    }
    Ok(())
}

#[test]
fn enforces_decoder_length_before_allocating() -> Result<(), MultibaseError> {
    let mut encoded = String::from("b");
    encoded.push_str(&"a".repeat(codec_base64url::MAX_BASE64URL_INPUT_LEN));
    let decoded = multibase_to_bytes(&encoded)?;
    assert_eq!(bytes_to_multibase_base32lower(&decoded), encoded);
    encoded.push('a');
    assert!(matches!(
        multibase_to_bytes(&encoded),
        Err(MultibaseError::InputTooLarge)
    ));
    Ok(())
}
