// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

#![no_main]

use codec_pem::{
    decode_pem, decode_pem_bundle, encode_pem, CodecPemBundleDecodeOptions,
    CodecPemSyntaxProfile, PemDecodePolicy, PemEncodeOptions, PemLabel,
};
use libfuzzer_sys::fuzz_target;

const ALL_LABELS: &[PemLabel] = &[
    PemLabel::PublicKey,
    PemLabel::PrivateKey,
    PemLabel::Certificate,
    PemLabel::CertificateRequest,
    PemLabel::EcPrivateKey,
    PemLabel::RsaPrivateKey,
    PemLabel::RsaPublicKey,
];

fuzz_target!(|data: &[u8]| {
    let strict = CodecPemBundleDecodeOptions::default();
    let _ = decode_pem_bundle(data, &strict);
    let compatible = CodecPemBundleDecodeOptions::default()
        .with_syntax_profile(CodecPemSyntaxProfile::CODEC_PEM_SYNTAX_PROFILE_COMPATIBLE);
    let _ = decode_pem_bundle(data, &compatible);

    if let Ok(text) = core::str::from_utf8(data) {
        let all_policy = PemDecodePolicy {
            allowed_labels: ALL_LABELS,
            ..PemDecodePolicy::default()
        };
        for policy in [PemDecodePolicy::default(), all_policy] {
            if let Ok(document) = decode_pem(text, policy) {
                if let Ok(encoded) =
                    encode_pem(document.label, &document.der, PemEncodeOptions::default())
                {
                    let repeated = decode_pem(&encoded, policy);
                    assert!(
                        matches!(repeated, Ok(ref value) if value.label == document.label && value.der == document.der)
                    );
                }
            }
        }
    }
});
