// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use cid::multibase::{decode as multibase_decode, Base};
use cid::Cid;
use multihash::Multihash;
use multihash_codetable::{Code, MultihashDigest};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::{decode_dag_cbor, CborError};

include!("generated/cid.rs");

const CID_V0_STRING_LEN: usize = 46;
const CID_MAX_DIGEST_BYTES: usize = 64;
const CID_V0_DIGEST_BYTES: usize = 32;
const CID_V0_PREFIX: [u8; 2] = [0x12, 0x20];
const CID_V1_VERSION: u8 = 1;
const VARINT_GROUP_BITS: usize = 7;
const VARINT_CONTINUATION: u8 = 0x80;
const VARINT_PAYLOAD: u8 = VARINT_CONTINUATION - 1;

impl core::fmt::Display for ParsedCid {
    fn fmt(&self, formatter: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        self.0.fmt(formatter)
    }
}

/// Returns the raw sha2-256 digest of `bytes`.
pub fn sha2_256_content_hash(bytes: &[u8]) -> ContentHash {
    Sha256::digest(bytes).into()
}

/// Returns a sha2-256 multihash of `bytes` for use in a CID.
pub fn dag_cbor_multihash(bytes: &[u8]) -> DagCborMultihash {
    DagCborMultihash(Code::Sha2_256.digest(bytes))
}

/// Computes the CIDv1 (dag-cbor, sha2-256) of `bytes` in canonical
/// base32-lower string form.
///
/// Hashes the supplied bytes as-is, without parsing CBOR or applying the
/// encoder/decoder size limit. Encode a value first to obtain a canonical block.
pub fn compute_cid_dag_cbor(bytes: &[u8]) -> String {
    dag_cbor_cid(dag_cbor_multihash(bytes)).to_string()
}

fn dag_cbor_cid(hash: DagCborMultihash) -> Cid {
    Cid::new_v1(DAG_CBOR_CODEC, hash.0)
}

/// Validate one canonical DAG-CBOR block and compare its CID text.
///
/// A match requires CIDv1, the DAG-CBOR codec, and the complete 32-byte SHA-256
/// digest of the validated block. Syntax-only CID admission does not relax any
/// of these verification requirements.
///
/// # Errors
///
/// Returns a typed DAG-CBOR error when the payload is malformed, noncanonical,
/// or exceeds the parser's resource limits. Use [`compute_cid_dag_cbor`] when
/// intentionally hashing opaque bytes without validating a DAG-CBOR block.
pub fn verify_dag_cbor_cid(
    cid_str: &str,
    bytes: &[u8],
) -> Result<DagCborCidVerification, CborError> {
    let _validated = Zeroizing::new(decode_dag_cbor(bytes)?);
    let expected_cid = dag_cbor_cid(dag_cbor_multihash(bytes));
    let expected = expected_cid.to_string();
    let Some((actual_cid, _base)) = parse_cid_string(cid_str, false) else {
        return Ok(DagCborCidVerification {
            status: CidVerificationStatus::InvalidCid,
            expected_cid: expected,
            actual_cid: String::new(),
        });
    };
    let actual = actual_cid.to_string();
    Ok(DagCborCidVerification {
        status: classify_parsed_cid(cid_str, &actual, &expected_cid, &actual_cid),
        expected_cid: expected,
        actual_cid: actual,
    })
}

fn classify_parsed_cid(
    supplied: &str,
    canonical: &str,
    expected: &Cid,
    actual: &Cid,
) -> CidVerificationStatus {
    // Textual canonicality is checked first so alternate representations
    // produce the same diagnostic whether or not the digest matches.
    if supplied != canonical {
        CidVerificationStatus::NonCanonical
    } else if expected == actual {
        CidVerificationStatus::Match
    } else {
        CidVerificationStatus::Mismatch
    }
}

/// Returns whether `s` has valid, bounded CID syntax.
///
/// CIDv1 hash codes and lengths are opaque: unknown codes, truncated digests,
/// and identity digests can pass. Use [`verify_dag_cbor_cid`] to verify content
/// against the DAG-CBOR/SHA-256 profile.
pub fn is_valid_cid_string(s: &str) -> bool {
    try_parse_cid(s).is_some()
}

/// Parses bounded CID syntax, returning `None` on a framing or limit failure.
///
/// Accepts CIDv0 and multibase CID strings up to [`MAX_CID_STRING_LEN`]. Paths,
/// non-minimal binary encodings, and trailing decoded bytes are rejected.
/// CIDv0 requires the full 32-byte SHA-256 multihash. CIDv1 accepts opaque hash
/// codes and 0..=64 digest bytes when the declared length matches the suffix;
/// successful parsing makes no hash-support or content-integrity claim.
pub fn try_parse_cid(s: &str) -> Option<ParsedCid> {
    parse_cid_string(s, true).map(|(cid, _base)| ParsedCid(cid))
}

fn has_valid_multibase_case(base: Base, payload: &str) -> bool {
    match base {
        Base::Base16Lower
        | Base::Base32Lower
        | Base::Base32PadLower
        | Base::Base32HexLower
        | Base::Base32HexPadLower
        | Base::Base36Lower => !payload.bytes().any(|byte| byte.is_ascii_uppercase()),
        Base::Base16Upper
        | Base::Base32Upper
        | Base::Base32PadUpper
        | Base::Base32HexUpper
        | Base::Base32HexPadUpper
        | Base::Base36Upper => !payload.bytes().any(|byte| byte.is_ascii_lowercase()),
        _ => true,
    }
}

fn parse_cid_string(s: &str, strict_case: bool) -> Option<(Cid, Option<Base>)> {
    if s.len() > MAX_CID_STRING_LEN {
        return None;
    }
    // The upstream string convenience parser also extracts CIDs from paths.
    // Decode the entire identifier ourselves so no prefix can be discarded.
    let (base, decoded) = if s.len() == CID_V0_STRING_LEN && s.starts_with("Qm") {
        (None, Base::Base58Btc.decode(s).ok()?)
    } else {
        let (base, bytes) = multibase_decode(s).ok()?;
        if base == Base::Identity {
            return None;
        }
        if strict_case {
            let payload = s.get(base.code().len_utf8()..)?;
            if !has_valid_multibase_case(base, payload) {
                return None;
            }
        }
        (Some(base), bytes)
    };
    let cid = parse_cid_wire(&decoded, base.is_some())?;
    Some((cid, base))
}

fn parse_cid_wire(bytes: &[u8], has_multibase_prefix: bool) -> Option<Cid> {
    if let Some(digest) = bytes.strip_prefix(&CID_V0_PREFIX) {
        // CIDv0 is exactly one full SHA-256 multihash with no multibase prefix.
        if has_multibase_prefix || digest.len() != CID_V0_DIGEST_BYTES {
            return None;
        }
        let hash = Multihash::wrap(u64::from(Code::Sha2_256), digest).ok()?;
        return Cid::new_v0(hash).ok();
    }

    // The only admitted explicit version has a one-octet wire encoding.
    let fields = bytes.strip_prefix(&[CID_V1_VERSION])?;
    let (codec, fields) = take_varint(fields)?;
    let (algorithm, fields) = take_varint(fields)?;
    let (declared, digest) = take_varint(fields)?;
    // CIDv1 syntax carries hash code and digest length independently. Preserve
    // opaque codes and bounded lengths here; content verifiers enforce their
    // own algorithm and full-digest requirements. The declared digest must
    // occupy the entire suffix before the storage-capacity check below.
    if usize::try_from(declared).ok()? != digest.len() {
        return None;
    }
    let hash = Multihash::wrap(algorithm, digest).ok()?;
    Some(Cid::new_v1(codec, hash))
}

fn take_varint(mut input: &[u8]) -> Option<(u64, &[u8])> {
    let mut value = 0;
    for shift in (0..u64::BITS).step_by(VARINT_GROUP_BITS) {
        let (&octet, remaining) = input.split_first()?;
        let payload = u64::from(octet & VARINT_PAYLOAD);
        // A shift by 63 is valid for u64 but silently discards all except the
        // lowest payload bit. Reject both overflow and continuation there.
        if shift == u64::BITS - 1 && octet > 1 {
            return None;
        }
        value |= payload << shift;
        if octet & VARINT_CONTINUATION == 0 {
            return (shift == 0 || payload != 0).then_some((value, remaining));
        }
        input = remaining;
    }
    None
}

#[cfg(kani)]
#[path = "cid_proof_tests.rs"]
mod proofs;
