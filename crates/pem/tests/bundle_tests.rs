// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

#![allow(clippy::unwrap_used, missing_docs)]
use base64::{engine::general_purpose::STANDARD, Engine as _};
use codec_pem::{
    decode_pem_bundle, CodecPemBundleDecodeOptions, CodecPemDecodeScope, CodecPemSyntaxProfile,
    PemError,
};

fn compatible() -> CodecPemBundleDecodeOptions {
    CodecPemBundleDecodeOptions::default()
        .with_syntax_profile(CodecPemSyntaxProfile::CODEC_PEM_SYNTAX_PROFILE_COMPATIBLE)
}
fn parity(input: &[u8]) {
    let original = pem::parse_many(input);
    let projected = decode_pem_bundle(input, &compatible());
    assert_eq!(original.is_ok(), projected.is_ok(), "{input:?}");
    if let (Ok(original), Ok(projected)) = (original, projected) {
        assert_eq!(original.len(), projected.blocks.len());
        for (old, new) in original.iter().zip(projected.blocks.iter()) {
            assert_eq!(old.tag(), new.label.as_ref());
            assert_eq!(old.contents(), new.der.as_ref());
        }
    }
}

#[test]
fn compatibility_matches_established_pem_admission_and_exact_der() {
    for size in 0_u8..64 {
        let der: Vec<u8> = (0..size).collect();
        let encoded = STANDARD.encode(&der);
        for label in [
            "CERTIFICATE",
            "PRIVATE KEY",
            "UNKNOWN LABEL",
            "custom label",
        ] {
            for newline in ["\n", "\r\n", "\r"] {
                let block = format!("-----BEGIN {label}-----{newline}{encoded}{newline}-----END {label}-----{newline}");
                parity(block.as_bytes());
                parity(format!("ignored prose{newline}{block}{block}unfinished -----BEGIN CERTIFICATE-----").as_bytes());
                parity(format!("-----BEGIN {label}-----{encoded}-----END {label}-----").as_bytes());
                for space in [" ", "\t", "\u{2003}"] {
                    let spaced = encoded
                        .chars()
                        .map(|c| format!("{c}{space}"))
                        .collect::<String>();
                    parity(format!("-----BEGIN {label}-----{newline}{spaced}{newline}-----END {label}-----").as_bytes());
                }
            }
            for (headers, body_newline) in [
                ("Name: Value\n\n", "\n"),
                ("Name: Value\r\n\r\n", "\r\n"),
                ("Broken header\n\n", "\n"),
            ] {
                parity(
                    format!(
                        "-----BEGIN {label}-----\n{headers}{encoded}{body_newline}-----END {label}-----"
                    )
                    .as_bytes(),
                );
            }
        }
    }
    for input in [
        b"not armor".as_slice(),
        b"-----BEGIN A-----!-----END A-----",
        b"-----BEGIN A-----AA==-----END B-----",
        b"-----BEGIN -----AA==-----END -----",
        b"-----BEGIN A-----AA==-----END A----",
        b"-----BEGIN A-----AA==-----END A-----\xff",
        b"------BEGIN A-----\nAA==\n-----END A-----\n",
        b"-----BEGIN A-----\nAA==\n------END A-----\n",
    ] {
        parity(input);
    }
}

#[test]
fn compatibility_preserves_partial_marker_admission() {
    let overlapping = b"-----B-----BEGIN A-----\nAQID\n-----END A-----\n";
    let decoded = decode_pem_bundle(overlapping, &compatible()).unwrap();
    assert_eq!(decoded.blocks.len(), 1);
    assert_eq!(decoded.blocks[0].der.as_ref(), &[1, 2, 3]);
    assert!(decode_pem_bundle(overlapping, &CodecPemBundleDecodeOptions::default()).is_err());
    for extra in 0..16 {
        let hyphens = "-".repeat(extra);
        for begin in ["-----BEGIN ", "-----BEGIN A-----"] {
            for end in ["-----END ", "-----END A-----"] {
                for prefix in ["", "prose", "\n"] {
                    let block =
                        format!("{prefix}{hyphens}{begin}A-----\nAQID\n{hyphens}{end}A-----\n");
                    parity(block.as_bytes());
                }
            }
        }
    }
}

#[test]
fn strict_profile_scope_limits_and_unknown_policy_values_fail_closed() {
    let strict = CodecPemBundleDecodeOptions::default();
    let block = b"-----BEGIN CERTIFICATE-----\nAQID\n-----END CERTIFICATE-----\n";
    assert_eq!(
        decode_pem_bundle(block, &strict).unwrap().blocks[0]
            .der
            .as_ref(),
        &[1, 2, 3]
    );
    for input in [
        b"prose\n".as_slice(),
        b"-----BEGIN CERTIFICATE-----AQID-----END CERTIFICATE-----",
        b"-----BEGIN CERTIFICATE-----\nX: Y\n\nAQID\n-----END CERTIFICATE-----",
        b"-----BEGIN CERTIFICATE-----\nAQ ID\n-----END CERTIFICATE-----",
    ] {
        assert!(decode_pem_bundle(input, &strict).is_err());
    }
    let pair = [block.as_slice(), block.as_slice()].concat();
    assert_eq!(
        decode_pem_bundle(&pair, &compatible().with_max_blocks(1)).err(),
        Some(PemError::ResourceLimitExceeded)
    );
    assert_eq!(
        decode_pem_bundle(block, &compatible().with_max_input_len(1)).err(),
        Some(PemError::InputTooLarge)
    );
    assert_eq!(
        decode_pem_bundle(block, &compatible().with_max_der_len(2)).err(),
        Some(PemError::DerTooLarge)
    );
    assert!(decode_pem_bundle(block, &compatible().with_max_der_len(3)).is_ok());
    let malformed = [
        block.as_slice(),
        b"-----BEGIN CERTIFICATE-----!-----END CERTIFICATE-----",
    ]
    .concat();
    assert_eq!(
        decode_pem_bundle(&malformed, &compatible()).err(),
        Some(PemError::InvalidBase64)
    );
    assert_eq!(
        decode_pem_bundle(
            &malformed,
            &compatible().with_scope(CodecPemDecodeScope::CODEC_PEM_DECODE_SCOPE_FIRST)
        )
        .unwrap()
        .blocks
        .len(),
        1
    );
    for options in [
        compatible().with_scope(999),
        compatible().with_syntax_profile(999),
    ] {
        assert_eq!(
            decode_pem_bundle(block, &options).err(),
            Some(PemError::InvalidOptions)
        );
    }
}

#[test]
fn strict_labels_and_line_endings_follow_the_declared_profile() {
    let options = CodecPemBundleDecodeOptions::default();
    for label in ["CERTIFICATE", "X509 CRL", "X.509-CERTIFICATE"] {
        for newline in ["\n", "\r\n", "\r"] {
            let block = format!(
                "-----BEGIN {label}-----{newline}AQID{newline}-----END {label}-----{newline}"
            );
            assert_eq!(
                decode_pem_bundle(block.as_bytes(), &options)
                    .unwrap()
                    .blocks[0]
                    .der
                    .as_ref(),
                &[1, 2, 3]
            );
        }
    }
    for label in [" A", "A ", "A--B", "A  B", "A -B", "lower"] {
        let block = format!("-----BEGIN {label}-----\nAQID\n-----END {label}-----\n");
        assert_eq!(
            decode_pem_bundle(block.as_bytes(), &options).err(),
            Some(PemError::InvalidBoundary)
        );
    }
}

#[test]
fn strict_armor_boundaries_occupy_separate_lines() {
    let options = CodecPemBundleDecodeOptions::default();
    let block = "-----BEGIN A-----\nAQID\n-----END A-----";
    for input in [
        format!(" {block}\n"),
        format!("\n\t{block}\n"),
        format!("{block}{block}\n"),
        format!("{block} {block}\n"),
        format!("{block} \t{block}\n"),
        format!("{block}\n {block}\n"),
        format!("{block} \n"),
        format!("\u{000c}{block}\n"),
        format!("\u{000c}\n{block}\n"),
        format!("\u{000b}\n{block}\n"),
    ] {
        assert_eq!(
            decode_pem_bundle(input.as_bytes(), &options).err(),
            Some(PemError::InvalidBoundary)
        );
    }
    for newline in ["\n", "\r", "\r\n"] {
        let input = format!("{newline}{block}{newline}{block}");
        assert_eq!(
            decode_pem_bundle(input.as_bytes(), &options)
                .unwrap()
                .blocks
                .len(),
            2
        );
    }
    assert!(decode_pem_bundle(format!("{block}\n\u{000c}").as_bytes(), &options).is_err());
}

#[test]
fn bundle_options_enforce_hard_ceilings() {
    let block = b"-----BEGIN CERTIFICATE-----\nAQID\n-----END CERTIFICATE-----\n";
    let over_16_mib = 16 * 1024 * 1024 + 1;
    for options in [
        CodecPemBundleDecodeOptions::default().with_max_input_len(over_16_mib),
        CodecPemBundleDecodeOptions::default().with_max_input_len(u32::MAX),
        CodecPemBundleDecodeOptions::default().with_max_der_len(over_16_mib),
        CodecPemBundleDecodeOptions::default().with_max_der_len(u32::MAX),
        CodecPemBundleDecodeOptions::default().with_max_blocks(4_097),
        CodecPemBundleDecodeOptions::default().with_max_blocks(u32::MAX),
    ] {
        assert_eq!(
            decode_pem_bundle(block, &options).err(),
            Some(PemError::InvalidOptions)
        );
    }
}

#[test]
fn compatible_mode_splits_earliest_header_separator_and_rejects_control_labels() {
    let crlf_header_lf_gap =
        b"-----BEGIN CERTIFICATE-----\r\nProc-Type: 4,ENCRYPTED\r\n\r\nAQID\n\nBAUG\n-----END CERTIFICATE-----\n";
    let decoded = decode_pem_bundle(crlf_header_lf_gap, &compatible()).unwrap();
    assert_eq!(decoded.blocks.len(), 1);
    assert_eq!(decoded.blocks[0].der.as_ref(), &[1, 2, 3, 4, 5, 6]);

    for control in [b'\0', b'\n', b'\r', 0x1b, 0x7f] {
        let mut crafted = b"-----BEGIN A".to_vec();
        crafted.push(control);
        crafted.extend_from_slice(b"B-----\nAQID\n-----END A");
        crafted.push(control);
        crafted.extend_from_slice(b"B-----\n");
        assert_eq!(
            decode_pem_bundle(&crafted, &compatible()).err(),
            Some(PemError::InvalidBoundary)
        );
    }
}

#[test]
fn streaming_pem_encode_and_ascii_bundle_decode_preserve_exact_semantics() {
    use codec_pem::{encode_pem, PemEncodeOptions, PemLabel, PemLineEnding};

    let der: Vec<u8> = (0..257).map(|i| u8::try_from(i % 251).unwrap()).collect();
    for line_width in [1_usize, 4, 13, 63, 64, 75, 76] {
        for line_ending in [PemLineEnding::Lf, PemLineEnding::Crlf] {
            let options = PemEncodeOptions {
                line_width,
                line_ending,
                ..PemEncodeOptions::default()
            };
            let armored = encode_pem(PemLabel::PrivateKey, &der, options).unwrap();
            let decoded =
                decode_pem_bundle(armored.as_bytes(), &CodecPemBundleDecodeOptions::default())
                    .unwrap();
            assert_eq!(decoded.blocks.len(), 1);
            assert_eq!(decoded.blocks[0].der.as_ref(), der.as_slice());
        }
    }

    // ASCII vertical tab (0x0b) and form feed (0x0c) are Unicode whitespace in COMPATIBLE mode.
    let vt_ff = b"-----BEGIN CERT-----\nAQ\x0bID\x0c\n-----END CERT-----\n";
    let decoded = decode_pem_bundle(vt_ff, &compatible()).unwrap();
    assert_eq!(decoded.blocks[0].der.as_ref(), &[1, 2, 3]);

    // Mid-stream '=' padding at a 256-byte chunk boundary must still fail closed.
    let mut padded_mid = b"-----BEGIN CERT-----\n".to_vec();
    padded_mid.extend_from_slice(&b"A".repeat(254));
    padded_mid.extend_from_slice(b"==\nAAAA\n-----END CERT-----\n");
    assert_eq!(
        decode_pem_bundle(&padded_mid, &CodecPemBundleDecodeOptions::default()).err(),
        Some(PemError::InvalidBase64)
    );

    // Blank lines and trailing form-feed (\x0c):
    // In COMPATIBLE mode, an unheadered blank line triggers legacy RFC 1421 header splitting
    // (matching `pem::parse_many`), whereas STRICT treats '\n' as body line-folding whitespace.
    let blank_line_pem = b"-----BEGIN CERT-----\nAQID\n\nBAUG\n-----END CERT-----\n";
    parity(blank_line_pem);
    assert_eq!(
        decode_pem_bundle(blank_line_pem, &compatible()).err(),
        Some(PemError::InvalidBody)
    );
    let strict_blank =
        decode_pem_bundle(blank_line_pem, &CodecPemBundleDecodeOptions::default()).unwrap();
    assert_eq!(strict_blank.blocks[0].der.as_ref(), &[1, 2, 3, 4, 5, 6]);

    let trailing_ff = b"-----BEGIN CERT-----\nAQID\n-----END CERT-----\n\x0c";
    parity(trailing_ff);
    let compat_ff = decode_pem_bundle(trailing_ff, &compatible()).unwrap();
    assert_eq!(compat_ff.blocks[0].der.as_ref(), &[1, 2, 3]);
    assert_eq!(
        decode_pem_bundle(trailing_ff, &CodecPemBundleDecodeOptions::default()).err(),
        Some(PemError::MissingBegin)
    );
}
