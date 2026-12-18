// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { failures } from "./generate_native_failures.mjs";
import { enumMembers, viewFields } from "./read_codec_descriptors.mjs";
import { registryEntries } from "./generate_multiformat.mjs";

function classification(kind, members, unknown, classifier) {
  const all = [...members, ["Unsupported", "unsupported " + unknown]];
  const classify = classifier ? `
pub(crate) fn classify_${classifier}(value: &str) -> ${kind} {
    match value {
${members.map(([key, text]) => `        "${text}" => ${kind}::${key},`).join("\n")}
        _ => ${kind}::Unsupported,
    }
}
` : "";
  return `/// Closed diagnostic classification without caller-supplied text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum ${kind} {
${all.map(([key, text]) => `    /// ${text}.\n    ${key},`).join("\n")}
}

impl core::fmt::Display for ${kind} {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str(match self {
${all.map(([key, text]) => `            Self::${key} => "${text}",`).join("\n")}
        })
    }
}
${classify}`;
}

function errors(file, keys, bindings) {
  const contexts = new Map([["DecodedTooShort", "(usize)"]]);
  for (const [name, members] of [
    ["UnknownCodecName", ["reason"]],
    ["KeyLengthMismatch", ["codec", "expected", "actual"]],
    ["KeyTooLarge", ["codec", "max", "actual"]],
    ["BindingTypeCodecMismatch", ["binding_type", "codec", "algorithm"]],
    ["BindingAlgorithmMismatch", ["binding_alg", "codec_algorithm"]],
    ["BindingAlgorithmMissing", ["binding_type"]],
  ]) {
    const fields = members.map((field) => {
      const type = ({ codec: "MultikeyCodecKind", reason: "CodecNameReason", binding_type: "BindingTypeKind",
        expected: "usize", actual: "usize", max: "usize" })[field] ?? "BindingAlgorithmKind";
      return `        /// Diagnostic ${field.replaceAll("_", " ")}.\n        ${field}: ${type},`;
    });
    contexts.set(name, " {\n" + fields.join("\n") + "\n    }");
  }
  return [
    classification("CodecNameReason", [], "codec name"),
    classification("MultikeyCodecKind", keys.map(({ key, name }) => [key, name]), "codec", "multikey_codec"),
    classification("BindingAlgorithmKind", keys.map(({ key, algorithm }) => [key, algorithm]), "algorithm", "binding_algorithm"),
    classification("BindingTypeKind", bindings.map(({ key, text }) => [key, text]), "binding type", "binding_type"),
    failures(file, "MultikeyError", { copy: false, fields: contexts }),
  ].join("\n");
}

export function multikeyApi(file, messages, upperCamel) {
  const path = "crates/multikey/src/generated/";
  const keys = registryEntries(file, upperCamel).filter(({ key }) => key);
  const bindings = enumMembers(file, "CodecKeyBindingType").filter(({ number }) => number).map(({ metadata }) => {
    const match = /^binding: ([A-Z]\w*) (\w+) (\*|[a-z0-9-]+)$/u.exec(metadata.trim());
    if (!match || !(match[3] === "*" ? match[2] === "Multikey" : keys.some(({ name }) => name === match[3]))) {
      throw new TypeError("unknown binding target");
    }
    return { key: match[1], text: match[2], codec: match[3] };
  });
  const validation = messages.get("CodecValidateKeyBindingRequest").field;
  if (validation.map(({ name }) => name).join() !== "binding_type,algorithm,multikey" ||
      !validation[1].proto3Optional || validation.some(({ type }) => type !== 9) ||
      viewFields(messages, "CodecMultikeyEncodeRequest").flat().join() !== "codec_name,string,public_key,bytes" ||
      viewFields(messages, "CodecMultikeyParseResult").flat().join() !==
        "codec_name,string,algorithm_name,string,public_key,bytes,expected_public_key_length,uint32,variable_public_key_length,bool") {
    throw new TypeError("invalid multikey payload");
  }
  return [
    [path + "errors.rs", errors(file, keys, bindings)],
    [path + "binding.rs", `/// Binding metadata borrowed from CodecValidateKeyBindingRequest.
pub struct KeyBindingInput<'a> {
    /// Exact binding type.
    pub binding_type: &'a str,
    /// Optional declared algorithm.
    pub algorithm: Option<&'a str>,
}

/// Whether the binding admits this registered public codec.
pub fn binding_type_matches_codec(binding_type: &str, codec_name: &str) -> bool {
    match binding_type {
${bindings.map(({ text, codec }) => {
    const policy = codec === "*" ? "matches!(codec_name, " + keys.map(({ name }) => '"' + name + '"').join(" | ") + ")" :
      'codec_name == "' + codec + '"';
    return `        "${text}" => ${policy},`;
  }).join("\n")}
        _ => false,
    }
}

/// Parse the encoded key before comparing its binding.
///
/// \`\`\`
/// use codec_multikey::{encode_multikey, validate_multikey_binding, KeyBindingInput};
/// let encoded = encode_multikey("ed25519-pub", &[7_u8; 32])?;
/// validate_multikey_binding(
///     KeyBindingInput { binding_type: "Multikey", algorithm: None },
///     &encoded,
/// )?;
/// # Ok::<(), codec_multikey::MultikeyError>(())
/// \`\`\`
///
/// \`\`\`compile_fail
/// use codec_multikey::{validate_multikey_binding, KeyBindingInput, ParsedMultikey};
/// fn validate(binding: KeyBindingInput<'_>, forged: &ParsedMultikey) {
///     let _ = validate_multikey_binding(binding, forged);
/// }
/// \`\`\`
pub fn validate_multikey_binding(binding: KeyBindingInput<'_>, encoded: &str) -> Result<(), MultikeyError> {
    validate_binding_fields(binding, &parse_multikey(encoded)?)
}

/// Validate a binding against previously parsed immutable metadata.
pub fn validate_key_binding(binding: KeyBindingInput<'_>, parsed: &ParsedMultikey) -> Result<(), MultikeyError> {
    validate_binding_fields(binding, parsed)
}
`],
    [path + "encode.rs", "const _: fn(&str, &[u8]) -> Result<String, MultikeyError> = self::encode_multikey;\n"],
    [path + "parse.rs", `/// Immutable CodecMultikeyParseResult owner. Binding validation relies on the
/// registered codec and algorithm being inseparable from the validated bytes.
///
/// \`\`\`compile_fail
/// use codec_multikey::parse_multikey;
/// if let Ok(mut parsed) = parse_multikey("invalid") {
///     parsed.alg = "Ed25519";
/// }
/// \`\`\`
pub struct ParsedMultikey {
    codec_name: &'static str,
    alg: &'static str,
    public_key: Zeroizing<Vec<u8>>,
    key_length: KeyLength,
}

impl zeroize::ZeroizeOnDrop for ParsedMultikey {}

impl ParsedMultikey {
    /// Canonical multicodec name.
    #[must_use]
    pub const fn codec_name(&self) -> &'static str {
        self.codec_name
    }

    /// Algorithm implied by the registered prefix.
    #[must_use]
    pub const fn algorithm_name(&self) -> &'static str {
        self.alg
    }

    /// Public payload without its multicodec prefix.
    #[must_use]
    pub fn public_key(&self) -> &[u8] {
        &self.public_key
    }

    /// Length policy enforced by the parser.
    #[must_use]
    pub const fn key_length(&self) -> KeyLength {
        self.key_length
    }

    /// Transfer responsibility for wiping the key to the caller.
    #[must_use]
    pub fn into_public_key(mut self) -> Vec<u8> {
        core::mem::take(&mut *self.public_key)
    }
}

const _: fn(&str) -> Result<ParsedMultikey, MultikeyError> = self::parse_multikey;
`],
  ];
}
