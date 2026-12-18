// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FieldDescriptorProto_Type: Type, FieldDescriptorProto_Label: Label } = require("@bufbuild/protobuf/wkt");

export function jsonApi(file, messages) {
  const prefix = "." + file.package + ".";
  function required(message, field, type) {
    const selected = messages.get(message).field.find((item) => item.name === field);
    if (!selected || selected.label !== Label.OPTIONAL || selected.proto3Optional ||
        (type === Type.BYTES ? selected.type !== type : selected.typeName !== prefix + type)) {
      throw new TypeError("unexpected JSON operation descriptor");
    }
    return selected;
  }
  const request = required("CodecApiOperationRequest", "json_decode", "CodecJsonDecodeRequest");
  const result = required("CodecApiOperationResult", "json_decode", "CodecJsonDecodeResult");
  if (result.number !== request.number || messages.get("CodecJsonDecodeRequest").field.length !== 2 ||
      messages.get("CodecJsonDecodeResult").field.length !== 1) throw new TypeError("ambiguous JSON operation");
  required("CodecJsonDecodeRequest", "encoded", Type.BYTES);
  required("CodecJsonDecodeRequest", "limits", "CodecJsonLimits");
  required("CodecJsonDecodeResult", "value", "CodecJsonValue");
  const reason = file.enumType.find((entry) => entry.name === "CodecErrorReason");
  if (!reason?.value.some((entry) => entry.name === "CODEC_ERROR_REASON_CANONICAL_INVALID_JSON")) {
    throw new TypeError("missing JSON error mapping");
  }
  const path = "codec_proto::generated::proto::" + file.package.replaceAll(".", "::");
  const message = (field) => field.typeName.slice(prefix.length);
  return [
    ["crates/codec/src/generated/json_api.rs", `pub use ${path}::{
    ${message(request)}, ${message(result)}, CodecJsonLimits, CodecJsonValue,
};

pub use decode::decode;
const _: fn(&[u8], Option<&Limits>) -> Result<DecodeResult, JsonError> = decode::decode;
`],
    ["crates/codec/src/generated/json_error.rs", `pub use ${path}::${reason.name};

/// A schema reason with no copied input or backend diagnostics.
#[derive(Clone, Copy, Debug, Eq, thiserror::Error, PartialEq)]
#[error("guarded JSON decoding failed")]
pub struct JsonError {
    reason: ${reason.name},
}

impl JsonError {
    pub(super) const fn new(reason: ${reason.name}) -> Self {
        Self { reason }
    }

    /// Return the canonical reason identifying the failure.
    #[must_use]
    pub const fn reason(self) -> ${reason.name} {
        self.reason
    }
}
`],
  ];
}
