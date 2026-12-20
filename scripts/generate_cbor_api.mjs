// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { variants } from "./generate_cbor_views.mjs";
import { enumMembers, viewFields } from "./read_codec_descriptors.mjs";
import { codecLimits } from "./read_codec_limits.mjs";

import { failures } from "./generate_native_failures.mjs";

function projection(messages, kind, dag = false) {
  const types = new Map([
    ["Unsigned", "u64"], ["Negative", "DeterministicCborNegativeInteger"],
    ["Bool", "bool"], ["Null", ""], ["Integer", dag ? "i64" : "DeterministicCborInteger"],
    ["Text", "String"], ["Bytes", "Vec<u8>"],
    ["Array", dag ? "Vec<CborValue>" : "Vec<DeterministicCborValue>"],
    ["Map", dag ? "Vec<(String, CborValue)>" : "Vec<DeterministicCborMapEntry>"],
  ]);
  const arms = variants(messages, kind).map(({ name }) => {
    const type = types.get(name);
    if (type === undefined) throw new TypeError("unsupported CBOR type");
    const native = dag ? ({ Integer: "Int", Text: "String" }[name] ?? name) : name;
    return `    /// CBOR ${name.toLowerCase()}.\n    ${native}${type ? "(" + type + ")" : ""},`;
  });
  return `/// Owned ${dag ? "DAG" : "deterministic"} CBOR ${kind}. Payloads are wiped on drop.
/// Validate transport depth and size before constructing recursive owners.
${dag ? "#[derive(PartialEq)]\n" : ""}#[non_exhaustive]
pub enum ${dag ? "Cbor" : "DeterministicCbor"}${kind} {
${arms.join("\n")}
}
`;
}

function deterministic(file, messages) {
  const entry = viewFields(messages, "CodecDeterministicCborMapEntry");
  if (entry.map(([key, type]) => key + ":" + type).join() !==
      "key:CodecDeterministicCborMapKey,value:CodecDeterministicCborValue") throw new TypeError("invalid CBOR entry");
  return `${failures(file, "DeterministicCborError")}
${failures(file, "DeterministicCborProfileError")}
${["Value", "Integer", "MapKey"].map((kind) => projection(messages, kind)).join("\n")}
/// Validated negative signed integer.
pub struct DeterministicCborNegativeInteger {
    value: i64,
}

impl DeterministicCborNegativeInteger {
    /// Return the validated integer.
    pub const fn value(&self) -> i64 {
        self.value
    }
}

impl DeterministicCborInteger {
    /// Construct an unsigned integer.
    pub const fn unsigned(value: u64) -> Self {
        Self::Unsigned(value)
    }

    /// Reject nonnegative values to keep the integer arms disjoint.
    pub const fn negative(value: i64) -> Result<Self, DeterministicCborProfileError> {
        if value < 0 {
            Ok(Self::Negative(DeterministicCborNegativeInteger { value }))
        } else {
            Err(DeterministicCborProfileError::NegativeIntegerMustBeNegative)
        }
    }
}

impl DeterministicCborMapKey {
    /// Take ownership of a UTF-8 key.
    pub fn text(value: String) -> Self {
        Self::Text(value)
    }
}

/// An ordered entry preserves duplicate keys until validation.
pub struct DeterministicCborMapEntry {
${entry.map(([name, type]) => "    " + name + ": " + type.slice(5) + ",").join("\n")}
}

impl DeterministicCborMapEntry {
    /// Take ownership of one entry.
    pub fn new(key: DeterministicCborMapKey, value: DeterministicCborValue) -> Self {
        Self { key, value }
    }
${entry.map(([name, type]) => `
    /// Borrow the ${name}.
    pub const fn ${name}(&self) -> &${type.slice(5)} {
        &self.${name}
    }`).join("\n")}

    /// Transfer ownership of the key and value without copying.
    #[must_use]
    pub fn into_parts(mut self) -> (DeterministicCborMapKey, DeterministicCborValue) {
        let key = core::mem::replace(
            &mut self.key,
            DeterministicCborMapKey::Integer(DeterministicCborInteger::unsigned(0)),
        );
        let value = core::mem::replace(&mut self.value, DeterministicCborValue::Null);
        (key, value)
    }
}

mod limits {
${limits(codecLimits(file).deterministicCbor, "DETERMINISTIC_CBOR").trimEnd().split("\n").map((line) => "    " + line).join("\n")}
    /// Minimum signed integer in the negative branch.
    pub const DETERMINISTIC_CBOR_NEGATIVE_MIN: i64 = i64::MIN;
    /// Maximum signed integer in the negative branch.
    pub const DETERMINISTIC_CBOR_NEGATIVE_MAX: i64 = -1;
}
`;
}

function limits(group, prefix) {
  return Object.entries(group).filter(([key]) => !["codec", "cidStringBytes"].includes(key)).map(([key, value]) => {
    const suffix = key.replace(/([A-Z])/gu, "_$1").toUpperCase().replace(/^(INPUT|OUTPUT)_BYTES$/u, "$1_LEN");
    const name = prefix === "DAG_CBOR" && key === "nestingDepth" ? "NESTING_DEPTH" : prefix + "_" + suffix;
    return `/// Upper bound for ${prefix} ${key}.\npub const MAX_${name}: usize = ${value};\n`;
  }).join("");
}

function operation(messages, name, request, result) {
  const input = messages.get("CodecApiOperationRequest").field.find((field) => field.name === name);
  const output = messages.get("CodecApiOperationResult").field.find((field) => field.name === name);
  if (!input || input.number !== output?.number || input.typeName !== ".reallyme.codec.v1.Codec" + request ||
      output.typeName !== ".reallyme.codec.v1.Codec" + result) throw new TypeError("invalid CBOR operation " + name);
}

function operations(messages, upperCamel) {
  const wrappers = [];
  for (const profile of ["dag_cbor", "deterministic_cbor"]) {
    const dag = profile === "dag_cbor";
    const prefix = dag ? "Cbor" : "DeterministicCbor";
    for (const verb of ["encode", "decode"]) {
      const branch = profile + "_" + verb;
      const schema = upperCamel(branch);
      operation(messages, branch, schema + "Request", schema + "Result");
      const encode = verb === "encode";
      const [input, output] = ["Request", "Result"].map((suffix) => viewFields(messages, "Codec" + schema + suffix));
      const [value, bytes] = encode ? [input, output] : [output, input];
      if (value.flat().join() !== "value,CodecDeterministicCborValue" || bytes.flat().join() !== "encoded,bytes") {
        throw new TypeError("invalid CBOR encoding");
      }
      const name = verb + "_" + profile;
      const argument = encode ? prefix + "Value" : "[u8]";
      const result = encode ? (dag ? "Vec<u8>" : "zeroize::Zeroizing<Vec<u8>>") : prefix + "Value";
      wrappers.push(`pub use ${name}::${name};
const _: fn(&${argument}) -> Result<${result}, ${prefix}Error> = ${name}::${name};
`);
    }
  }
  return wrappers.join("\n");
}

function cid(file, messages, upperCamel) {
  const { codec, cidStringBytes } = codecLimits(file).dagCbor;
  const statuses = enumMembers(file, "CodecCidVerificationStatus").filter(({ number }) => number !== 0);
  const fields = viewFields(messages, "CodecDagCborVerifyCidResult");
  if (!codec || !cidStringBytes || !statuses.length ||
      fields.flat().join() !== "valid,bool,expected_cid,string,actual_cid,string") throw new TypeError("invalid CID result");
  const calls = [
    ["dag_cbor_compute_cid", "BytesRequest", "TextResult", "compute_cid_dag_cbor", "String"],
    ["dag_cbor_multihash", "BytesRequest", "BytesResult", "dag_cbor_multihash", "DagCborMultihash"],
    ["dag_cbor_sha256_content_hash", "BytesRequest", "BytesResult", "sha2_256_content_hash", "ContentHash"],
    ["is_valid_cid_string", "TextRequest", "BoolResult", "is_valid_cid_string", "bool"],
    ["try_parse_cid", "TextRequest", "OptionalTextResult", "try_parse_cid", "Option<ParsedCid>"],
    ["dag_cbor_verify_cid", "DagCborVerifyCidRequest", "DagCborVerifyCidResult", "verify_dag_cbor_cid", "Result<DagCborCidVerification, CborError>"],
  ];
  operation(messages, "dag_cbor_codec_code", "EmptyRequest", "Uint32Result");
  return `/// DAG-CBOR multicodec code.
pub const DAG_CBOR_CODEC: u64 = ${codec};
/// Bound multibase conversion work before decoding a CID.
pub const MAX_CID_STRING_LEN: usize = ${cidStringBytes};
/// A SHA-256 digest.
pub type ContentHash = [u8; CID_V0_DIGEST_BYTES];

/// An owned SHA-256 multihash.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DagCborMultihash(Multihash<CID_MAX_DIGEST_BYTES>);

/// Syntax-validated CID. Verification requires a separate content check.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCid(Cid);

${[["DagCborMultihash", ["code", "size", "digest", "to_bytes"]], ["ParsedCid", ["to_bytes"]]].map(([type, names]) =>
  `impl ${type} {
${names.map((name) => `    /// Return the ${name === "to_bytes" ? "canonical binary representation" : name}.
    pub fn ${name}(&self) -> ${({ code: "u64", size: "u8", digest: "&[u8]", to_bytes: "Vec<u8>" })[name]} {
        self.0.${name}()
    }`).join("\n")}
}`).join("\n\n")}

/// Detailed verification outcome. Only Match projects to true.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CidVerificationStatus {
${statuses.map(({ identifier }) => "    /// " + identifier + ".\n    " + upperCamel(identifier.replace(/^CODEC_CID_VERIFICATION_STATUS_/u, "")) + ",").join("\n")}
}

/// CID verification with canonical diagnostics.
#[must_use]
pub struct DagCborCidVerification {
    status: CidVerificationStatus,
    expected_cid: String,
    actual_cid: String,
}

impl DagCborCidVerification {
    /// Detailed comparison result.
    pub const fn status(&self) -> CidVerificationStatus {
        self.status
    }
${fields.slice(1).map(([name]) => `    /// Borrow the canonical CID, empty when unavailable.
    pub fn ${name}(&self) -> &str {
        self.${name}.as_str()
    }`).join("\n")}
    /// Transfer both strings without copying.
    pub fn into_parts(self) -> (CidVerificationStatus, String, String) {
        (self.status, self.expected_cid, self.actual_cid)
    }
}

${calls.map(([branch, input, output, name, result]) => {
    operation(messages, branch, input, output);
    const params = { BytesRequest: "&[u8]", TextRequest: "&str", DagCborVerifyCidRequest: "&str, &[u8]" }[input];
    return `const _: fn(${params}) -> ${result} = self::${name};`;
  }).join("\n")}`;
}

export function cborApi(file, messages, upperCamel) {
  const path = "crates/cbor/src/generated/";
  return [
    [path + "api.rs", failures(file, "CborError") + "\n" + operations(messages, upperCamel)],
    [path + "limits.rs", limits(codecLimits(file).dagCbor, "DAG_CBOR")],
    [path + "value.rs", projection(messages, "Value", true)],
    [path + "deterministic.rs", deterministic(file, messages)],
    [path + "cid.rs", cid(file, messages, upperCamel)],
  ];
}
