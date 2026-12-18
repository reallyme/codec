// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createRequire } from "node:module";
const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FieldDescriptorProto_Type: Type } = require("@bufbuild/protobuf/wkt");

const sources = new Map([
  ["abi_version", "CODEC_ABI_VERSION"],
  ["max_input_bytes", "MAX_CODEC_FFI_INPUT_BYTES"],
  ["max_output_bytes", "MAX_CODEC_FFI_OUTPUT_BYTES"],
  ["max_operation_response_bytes", "codec_proto::MAX_CODEC_PROTO_MESSAGE_BYTES"],
]);
for (const component of ["major", "minor", "patch"]) {
  sources.set("package_" + component, 'env!("CARGO_PKG_VERSION_' + component.toUpperCase() + '").parse::<u32>().unwrap_or(u32::MAX)');
}

export function cApi(messages) {
  const fields = messages.get("CodecProviderInfo").field;
  if (fields.length !== sources.size || !messages.has("CodecApiOperationRequest") ||
      !messages.has("CodecApiOperationResponse")) throw new TypeError("incomplete C contract");
  const lines = [
    "/// C ABI version required before resolving other provider symbols.",
    "pub const CODEC_ABI_VERSION: u32 = codec_proto::CODEC_PROVIDER_ABI_VERSION;", "",
  ];
  for (const field of fields) {
    const source = sources.get(field.name);
    const size = field.name.startsWith("max_");
    if (!source || field.type !== (size ? Type.UINT64 : Type.UINT32)) throw new TypeError("invalid C provider field");
    const name = field.name.replace(/^package_/u, "package_version_").replace(/^max_(input|output)_/u, "max_ffi_$1_");
    lines.push("/// Returns `CodecProviderInfo." + field.name + "` for the loaded provider.",
      "#[no_mangle]", 'pub extern "C" fn rm_codec_' + name + "() -> " + (size ? "usize" : "u32") + " {",
      "    " + source, "}", "");
  }
  for (const json of [false, true]) {
    const suffix = json ? "_json" : "";
    lines.push("/// Execute a " + (json ? "ProtoJSON" : "binary") + " request and return a binary CodecApiOperationResponse.",
      "/// Codec failures are encoded in the response. Status reports transport failures only.",
      "///", "/// # Safety", "/// The caller owns all storage for this call. Nonempty input must be readable",
      "/// and nonempty output writable for the supplied lengths. Input and output may",
      "/// overlap. The aligned writable length slot must be disjoint from both buffers.",
      "/// Pass a null output with zero capacity to probe the required size.",
      "#[no_mangle]", 'pub unsafe extern "C" fn rm_codec_process_operation' + suffix + "(",
      "    request_ptr: *const u8,", "    request_len: usize,", "    output_ptr: *mut u8,",
      "    output_len: usize,", "    len_out: *mut usize,", ") -> CodecStatus {",
      "    crate::guard::ffi_guard(|| {", "        operation::process_operation_boundary(",
      "            request_ptr,", "            request_len,", "            output_ptr,", "            output_len,",
      "            len_out,", "            codec_proto::MAX_CODEC_PROTO_" + (json ? "JSON" : "MESSAGE") + "_BYTES,",
      "            codec_runtime::operation_contract::process_operation_response" + suffix + ",",
      "        )", "    })", "}", "");
  }
  return lines.join("\n");
}
