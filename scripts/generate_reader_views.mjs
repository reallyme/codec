// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { prefixView, tlvViews } from "./generate_tlv_views.mjs";
import { enumMembers, viewFields } from "./read_codec_descriptors.mjs";

// The wire receipts retain source offsets. Native views borrow the corresponding
// slices and keep parser state private so callers cannot forge a validated view.
export function readerViews(file, messages, requirePair) {
  requirePair("der_decode", "DerDecodeRequest", "DerValue");
  requirePair("der_read", "DerReadRequest", "DerReadResult");
  requirePair("general_cbor_cursor", "GeneralCborSourceRequest", "GeneralCborFrames");
  requirePair("general_cbor_inspect", "GeneralCborInspectRequest", "GeneralCborInspectionResult");
  requirePair("general_cbor_validate_embedded", "GeneralCborEmbeddedRequest", "GeneralCborFrame");
  // These views omit copies of the source and replace wire offsets with
  // borrows. Reject a change to the fields that establish those borrows.
  for (const [name, shape] of [
    ["DerDecodeRequest", "encoded,bytes,limits,CodecDerLimits,schema,CodecDerSchema"],
    ["DerSchema", "kind,CodecDerType,children,repeated CodecDerSchema"],
    ["DerReadRequest", "encoded,bytes,limits,CodecDerLimits,kind,CodecDerType"],
    ["DerReadResult", "value,CodecDerValue,consumed_bytes,uint64"],
    ["GeneralCborSourceRequest", "encoded,bytes,options,CodecGeneralCborOptions"],
    ["GeneralCborFloat", "width,CodecGeneralCborFloatWidth,bits,uint64"],
    ["GeneralCborFrames", "values,repeated CodecGeneralCborFrame,consumed_bytes,uint64,options,CodecGeneralCborOptions"],
    ["GeneralCborFrame", "received,CodecByteSpan,header_bytes,CodecByteSpan,body,CodecByteSpan," +
      "header,CodecGeneralCborHeader,validated,bool,options,CodecGeneralCborOptions"],
    ["GeneralCborChunks", "values,repeated CodecByteSpan"],
    ["GeneralCborTaggedBytes", "tag,uint64,received,CodecByteSpan,payload,CodecByteSpan"],
    ["ByteSpan", "offset,uint64,length,uint64"],
    ["BytesResult", "value,bytes"],
  ]) {
    if (viewFields(messages, "Codec" + name).flat().join() !== shape) {
      throw new TypeError("incompatible native projection " + name);
    }
  }
  const root = "crates/codec/src/generated/";
  const cbor = "crates/cbor/src/generated/";
  const cases = (name, prefix) => enumMembers(file, name).filter(({ number }) => number !== 0)
    .map(({ identifier }) => identifier.slice(prefix.length).toLowerCase());
  const der = cases("CodecDerType", "CODEC_DER_TYPE_");
  const inspections = cases("CodecGeneralCborInspection", "CODEC_GENERAL_CBOR_INSPECTION_");
  const floats = cases("CodecGeneralCborFloatWidth", "CODEC_GENERAL_CBOR_FLOAT_WIDTH_");
  const fields = (name) => viewFields(messages, "CodecTlv" + name);
  return [
    [root + "tlv_borrowed.rs", ["Identifier", "Length"].map((name) => prefixView(name, fields(name))).join("\n")],
    [root + "tlv_view.rs", tlvViews(fields("Header"), fields("Frame"))],
    [root + "der_reader.rs", derReader(der)],
    [root + "der_document.rs", derDocument()],
    [cbor + "general_cursor.rs", cursorView()],
    [cbor + "general_frame.rs", frameViews(inspections)],
    [cbor + "general_number.rs", floatView(floats)],
    [cbor + "general_output.rs", encodedView()],
    [cbor + "general_metadata.rs", headerView()],
  ];
}

function derReader(kinds) {
  const projections = new Map([
    ["unsigned_integer", `    /// Read one canonical nonnegative INTEGER as a minimal big-endian magnitude.
    ///
    /// A necessary DER sign octet is removed; zero is the nonempty slice \`[0]\`.
    /// This operation performs no curve-specific validation or normalization.
    pub fn read_unsigned_integer(&mut self) -> Result<&'a [u8], DerError> {
        self.implement_read_unsigned_integer()
    }`],
    ["integer", `    /// Read one canonical signed INTEGER, preserving its two's-complement bytes.
    pub fn read_integer(&mut self) -> Result<DerIntegerRef<'a>, DerError> {
        self.implement_read_integer()
    }`],
    ["boolean", `    /// Read a canonical BOOLEAN: only \`00\` and \`ff\` are accepted value octets.
    pub fn read_boolean(&mut self) -> Result<bool, DerError> {
        self.implement_read_boolean()
    }`],
    ["octet_string", `    /// Read one primitive OCTET STRING without interpreting or copying its bytes.
    pub fn read_octet_string(&mut self) -> Result<&'a [u8], DerError> {
        self.implement_read_octet_string()
    }`],
    ["bit_string", `    /// Read a primitive BIT STRING, validating its count and unused padding bits.
    ///
    /// Named-bit schemas must additionally enforce DER trailing-zero removal.
    pub fn read_bit_string(&mut self) -> Result<DerBitStringRef<'a>, DerError> {
        self.implement_read_bit_string()
    }`],
    ["null", `    /// Read NULL; its content length must be zero.
    pub fn read_null(&mut self) -> Result<(), DerError> {
        self.implement_read_null()
    }`],
    ["object_identifier", `    /// Read canonical OBJECT IDENTIFIER contents without interpreting its arcs.
    pub fn read_object_identifier(&mut self) -> Result<DerOidRef<'a>, DerError> {
        self.implement_read_object_identifier()
    }`],
    ["utf8_string", `    /// Read canonical UTF8String contents as a borrowed UTF-8 string.
    pub fn read_utf8_string(&mut self) -> Result<&'a str, DerError> {
        self.implement_read_utf8_string()
    }`],
    ["sequence", `    /// Decode exactly the contents of one SEQUENCE using its expected schema.
    pub fn read_sequence<T>(
        &mut self,
        decode: impl FnOnce(&mut Self) -> Result<T, DerError>,
    ) -> Result<T, DerError> {
        self.implement_read_sequence(decode)
    }`],
    ["set_of", `    /// Decode SET OF contents, requiring lexicographically ordered DER elements.
    ///
    /// Equal encodings are permitted; the caller selects the repeated element's
    /// schema. This method does not implement ASN.1 SET component tag ordering.
    pub fn read_set_of<T>(
        &mut self,
        decode: impl FnOnce(&mut Self) -> Result<T, DerError>,
    ) -> Result<T, DerError> {
        self.implement_read_set_of(decode)
    }`],
  ]);
  return `/// Schema-directed, nonallocating DER reader with a sticky failure state.
///
/// Construct through [\`super::decode_der\`]. Reader state and borrowed payloads
/// deliberately have no Debug, Clone, or serialization implementation. Shared
/// element accounting is propagated through every nested container.
pub struct DerReader<'a> {
    input: &'a [u8],
    inner: SliceReader<'a>,
    limits: DerLimits,
    container: Container,
    depth: usize,
    elements: usize,
    values: usize,
    previous: Option<&'a [u8]>,
    failed: Option<DerErrorReason>,
}
impl<'a> DerReader<'a> {
    /// Return true only when this container is exhausted and has not failed.
    #[must_use]
    pub fn is_finished(&self) -> bool {
        self.implement_is_finished()
    }
    /// Require exact consumption; an ignored earlier error remains an error.
    pub fn finish(&mut self) -> Result<(), DerError> {
        self.implement_finish()
    }
${project(kinds, projections)}
}
`;
}

function derDocument() {
  return `/// Decode exactly one DER value using the caller's typed ASN.1 schema.
///
/// The closure cannot make a failed read succeed by ignoring its error. The
/// document and every opened container must be exhausted before success. Input
/// bytes are borrowed; the decoder never assumes ownership or wipes the input.
pub fn decode_der<'a, T>(
    input: &'a [u8],
    limits: DerLimits,
    decode: impl FnOnce(&mut DerReader<'a>) -> Result<T, DerError>,
) -> Result<T, DerError> {
    implement_decode_der(input, limits, decode)
}
`;
}

function cursorView() {
  return `/// Framing cursor for a bounded sequence. Limits accumulate across items.
/// After a parsing error it is fused; no malformed suffix can be skipped.
/// Empty sequences are allowed, while \`frame_exact\` requires one item.
pub struct Cursor<'a> {
    input: &'a [u8],
    offset: usize,
    consumed: &'a [u8],
    remaining: &'a [u8],
    budget: Budget,
    lengths: LengthPolicy,
    failed: bool,
}
impl<'a> Cursor<'a> {
    /// Create a cursor with explicit transport and indefinite-length limits.
    pub fn new(input: &'a [u8], limits: Limits, lengths: LengthPolicy) -> Result<Self, CborError> {
        Self::implement_new(input, limits, lengths)
    }
    /// Exact successfully consumed received span.
    #[must_use]
    pub fn consumed_bytes(&self) -> &'a [u8] {
        self.consumed
    }
    /// Remaining received span, including an item that failed to frame.
    #[must_use]
    pub fn remaining_bytes(&self) -> &'a [u8] {
        self.remaining
    }
}
`;
}

function frameViews(inspections) {
  const projections = new Map([
    ["received_bytes", `    /// Exact complete received item, with its original headers and ordering.
    #[must_use]
    pub const fn received_bytes(&self) -> &'a [u8] {
        self.encoded
    }`],
    ["integer", `    /// Extract an integer without truncating either argument domain.
    pub fn integer(&self) -> Result<Integer, CborError> {
        self.implement_integer()
    }`],
    ["float", `    /// Extract protected floating-point bits.
    pub fn float(&self) -> Result<Float, CborError> {
        self.implement_float()
    }`],
    ["simple_value", `    /// Extract an untagged simple value (20/21 are booleans, 22 is null).
    pub fn simple_value(&self) -> Result<u8, CborError> {
        self.implement_simple_value()
    }`],
    ["bool", `    /// Extract an untagged boolean; other simple values have a different type.
    pub fn as_bool(&self) -> Result<bool, CborError> {
        self.implement_as_bool()
    }`],
    ["bytes", `    /// Borrow definite byte-string contents; chunked strings have no single span.
    pub fn as_bytes(&self) -> Result<&'a [u8], CborError> {
        self.implement_as_bytes()
    }`],
    ["text", `    /// Borrow definite text, checking UTF-8 even on a framing-only receipt.
    pub fn as_text(&self) -> Result<&'a str, CborError> {
        self.implement_as_text()
    }`],
    ["string_chunks", `    /// Iterate borrowed contents of string chunks. Definite strings yield once.
    /// Framing-only text chunks still require UTF-8 validation by the consumer.
    pub fn string_chunks(&self) -> Result<StringChunks<'a>, CborError> {
        self.implement_string_chunks()
    }`],
    ["children", `    /// Traverse direct array children, alternating map keys/values, or a tag's
    /// single child. This framing cursor has its own cumulative limits; it does
    /// not inherit or strengthen a parent's validity claim.
    pub fn children(&self) -> Result<Cursor<'a>, CborError> {
        self.implement_children()
    }`],
    ["tagged_bytes", `    /// Borrow an arbitrary tag's exact outer wrapper and contiguous byte payload.
    /// No claim is made about embedded CBOR or registered tag semantics.
    pub fn tagged_bytes(&self) -> Result<TaggedBytes<'a>, CborError> {
        self.implement_tagged_bytes()
    }`],
  ]);
  return `/// Receipt for one well-formed item, without a basic-validity claim.
///
/// Framing allows invalid UTF-8 and equivalent map keys. Use \`validate_exact\`
/// or \`Frame::validate\` when the basic generic data model is required. Tag
/// semantics are always separate. All payload spans borrow the original owner.
pub struct Frame<'a> {
    pub(super) encoded: &'a [u8],
    pub(super) body: &'a [u8],
    pub(super) header: Header<'a>,
    pub(super) limits: Limits,
    pub(super) lengths: LengthPolicy,
}
impl<'a> Frame<'a> {
    /// Inspect the original header without reconstructing it.
    #[must_use]
    pub const fn header(&self) -> &Header<'a> {
        &self.header
    }
    /// Validate this receipt using a fresh, caller-selected resource budget.
    pub fn validate(&self, profile: Profile, limits: Limits) -> Result<Item<'a>, CborError> {
        self.implement_validate(profile, limits)
    }
${project(inspections.filter((kind) => kind !== "body_bytes"), projections)}
}
/// Basic-valid item under the recorded profile. Registered tag semantics are
/// opaque; this receipt never implies application-level or tag-24 validation.
pub struct Item<'a> {
    frame: Frame<'a>,
    profile: Profile,
}
impl<'a> Item<'a> {
    /// Borrow its exact framing receipt and typed accessors.
    #[must_use]
    pub const fn frame(&self) -> &Frame<'a> {
        &self.frame
    }
    /// Inspect the guarantees selected at validation.
    #[must_use]
    pub const fn profile(&self) -> Profile {
        self.profile
    }
    /// Iterate direct children as validated items under the same profile.
    ///
    /// A parent validated under a profile has every descendant validated
    /// under it, so children keep the validated receipt type. Map children
    /// alternate key and value; a tag yields its single enclosed item.
    pub fn children(&self) -> Result<ItemChildren<'a>, CborError> {
        self.implement_children()
    }
}
/// Validated direct children of an [\`Item\`], in received order.
pub struct ItemChildren<'a> {
    frames: Cursor<'a>,
    profile: Profile,
}
/// Exact tagged wrapper and opaque byte contents, both tied to the input owner.
pub struct TaggedBytes<'a> {
    tag: u64,
    outer: &'a [u8],
    payload: &'a [u8],
}
impl<'a> TaggedBytes<'a> {
    /// Registered or unregistered tag argument.
    #[must_use]
    pub const fn tag(&self) -> u64 {
        self.tag
    }
    /// Complete original tagged item including the byte-string header.
    #[must_use]
    pub const fn received_bytes(&self) -> &'a [u8] {
        self.outer
    }
    /// Exact opaque byte-string contents, without either wrapper header.
    #[must_use]
    pub const fn payload_bytes(&self) -> &'a [u8] {
        self.payload
    }
    /// For standard tag 24 only, validate exactly one embedded CBOR item.
    /// Empty payloads and payloads containing trailing items are rejected.
    pub fn validate_embedded(
        &self,
        profile: Profile,
        limits: Limits,
    ) -> Result<Item<'a>, CborError> {
        self.implement_validate_embedded(profile, limits)
    }
}
/// Borrowed chunks with no concatenation or structural allocation.
pub struct StringChunks<'a> {
    remaining: &'a [u8],
    definite: bool,
    done: bool,
}
`;
}

function floatView(widths) {
  const projections = new Map();
  for (const width of widths) {
    const bits = /^binary(16|32|64)$/u.exec(width)?.[1];
    if (!bits) throw new TypeError("unsupported CBOR float width");
    projections.set(width, `    /// Preserve all ${width} bits.
    #[must_use]
    pub const fn ${width}(bits: u${bits}) -> Self {
        Self {
            bits: FloatBits::Binary${bits}(bits),
        }
    }`);
  }
  return `/// Owned floating-point bits, zeroized on drop without content-printing traits.
///
/// NaN payloads and signs are retained. Shortening a NaN preserves its
/// significand by right-side zero extension, rather than canonicalizing it.
pub struct Float {
    bits: FloatBits,
}
impl Float {
    /// Preserve a Rust binary64 value's bits.
    #[must_use]
    pub fn from_f64(value: f64) -> Self {
        Self::binary64(value.to_bits())
    }
    /// Inspect representation width.
    #[must_use]
    pub const fn width(&self) -> FloatWidth {
        match self.bits {
            FloatBits::Binary16(_) => FloatWidth::Binary16,
            FloatBits::Binary32(_) => FloatWidth::Binary32,
            FloatBits::Binary64(_) => FloatWidth::Binary64,
        }
    }
    /// Explicitly extract the original bits; callers own any resulting copy.
    #[must_use]
    pub fn bits(&self) -> u64 {
        match self.bits {
            FloatBits::Binary16(value) => u64::from(value),
            FloatBits::Binary32(value) => u64::from(value),
            FloatBits::Binary64(value) => value,
        }
    }
    /// Inspect whether the represented value is a NaN.
    #[must_use]
    pub fn is_nan(&self) -> bool {
        self.implement_is_nan()
    }
    /// Inspect whether the represented value is finite.
    #[must_use]
    pub fn is_finite(&self) -> bool {
        self.implement_is_finite()
    }
    /// Convert without losing a NaN's sign or significand.
    #[must_use]
    pub fn to_f64(&self) -> f64 {
        self.implement_to_f64()
    }
${project(widths, projections)}
}
`;
}

function encodedView() {
  return `/// Protected general CBOR output. The initialized allocation is wiped on drop,
/// including partial output on every encoding or validation failure.
pub struct EncodedCbor {
    bytes: Zeroizing<Vec<u8>>,
}
impl EncodedCbor {
    /// Borrow the protected encoding. Copies made by the caller need an owner
    /// that provides the same memory hygiene as the original allocation.
    #[must_use]
    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }

    /// Transfer ownership of the protected encoding without copying.
    #[must_use]
    pub fn into_zeroizing(mut self) -> Zeroizing<Vec<u8>> {
        Zeroizing::new(core::mem::take(&mut *self.bytes))
    }
}
`;
}

function headerView() {
  return `/// Borrowed received header. Successful header decoding makes no payload claim.
///
/// Numeric argument copies are wiped on drop. The received bytes remain owned
/// by the caller, which must provide a zeroizing owner for sensitive input.
pub struct Header<'a> {
    encoded: &'a [u8],
    major: MajorType,
    width: ArgumentWidth,
    argument: Option<u64>,
}
impl<'a> Header<'a> {
    /// Exact received header bytes, including any non-preferred width.
    #[must_use]
    pub const fn received_bytes(&self) -> &'a [u8] {
        self.encoded
    }
    /// Inspect the major type.
    #[must_use]
    pub const fn major_type(&self) -> MajorType {
        self.major
    }
    /// Inspect the received argument or float-payload width.
    #[must_use]
    pub const fn argument_width(&self) -> ArgumentWidth {
        self.width
    }
    /// Return an integer argument; floats, indefinite lengths, and breaks have none.
    #[must_use]
    pub fn argument(&self) -> Option<u64> {
        self.implement_argument()
    }
    /// Observe shortest argument encoding independently of payload validation.
    /// Floats, indefinite lengths, and breaks return \`None\`.
    #[must_use]
    pub fn has_preferred_argument(&self) -> Option<bool> {
        self.implement_has_preferred_argument()
    }
    /// Observe whether a float uses the shortest width that holds its value
    /// exactly, including NaN significands. Non-float headers return \`None\`.
    pub fn has_preferred_float(&self) -> Result<Option<bool>, CborError> {
        self.implement_has_preferred_float()
    }
    /// Inspect whether this header carries IEEE floating-point bits.
    #[must_use]
    pub const fn is_float(&self) -> bool {
        self.implement_is_float()
    }
    /// Extract owned protected floating-point bits, if present.
    pub fn float(&self) -> Result<Option<Float>, CborError> {
        self.implement_float()
    }
    /// Extract a simple-value code; floats and breaks return \`None\`.
    pub fn simple_value(&self) -> Result<Option<u8>, CborError> {
        self.implement_simple_value()
    }
}
`;
}

function project(keys, projections) {
  return keys.map((key) => {
    if (!projections.has(key)) throw new TypeError("unsupported native reader projection " + key);
    return projections.get(key);
  }).join("\n");
}
