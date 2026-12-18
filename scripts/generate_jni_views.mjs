// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createRequire } from "node:module";

const require = createRequire(new URL("../packages/ts/package.json", import.meta.url));
const { FieldDescriptorProto_Type: Type, FieldDescriptorProto_Label: Label } =
  require("@bufbuild/protobuf/wkt");

// The two language declarations must share the exact symbol and width.
// An out-of-range unsigned limit is a provider mismatch on the JVM.
export function jniViews(messages, lowerCamel) {
  const prefix = "Java_me_really_codec_ReallyMeCodecNative_";
  const rust = [];
  const kotlin = ["package me.really.codec", "", "internal object ReallyMeCodecNative {"];
  function getter(name, wide, expression) {
    const type = wide ? "jlong" : "jint";
    kotlin.push("    external fun " + name + "Native(): " + (wide ? "Long" : "Int"), "");
    rust.push("/// Native provider " + name + ".", "#[no_mangle]",
      'pub extern "system" fn ' + prefix + name + "Native(",
      "    _env: EnvUnowned<'_>,", "    _receiver: JObject<'_>,",
      ") -> " + type + " {", "    " + expression, "}", "");
  }
  getter("probe", false, "1");
  const provider = messages.get("CodecProviderInfo");
  if (!provider?.field.length || !messages.has("CodecApiOperationRequest") ||
      !messages.has("CodecApiOperationResponse")) throw new TypeError("missing JNI descriptor");
  for (const field of provider.field) {
    const wide = field.type === Type.UINT64;
    if ((!wide && field.type !== Type.UINT32) || field.proto3Optional || field.label !== Label.OPTIONAL) {
      throw new TypeError("unsupported provider getter");
    }
    const name = field.name.replace(/^package_/u, "package_version_")
      .replace(/^max_(input|output)_/u, "max_ffi_$1_");
    getter(lowerCamel(name), wide, (wide ? "jlong" : "jint") + "::try_from(rm_codec_" + name + "()).unwrap_or(-1)");
  }
  for (const json of [false, true]) {
    const name = json ? "processOperationJsonNative" : "processOperationNative";
    kotlin.push("    external fun " + name + "(" + (json ? "requestJson" : "request") + ": ByteArray): ByteArray", "");
    rust.push("/// Process a " + (json ? "ProtoJSON" : "binary") + " CodecApiOperationRequest.",
      "#[no_mangle]", 'pub extern "system" fn ' + prefix + name + "<'local>(",
      "    env: EnvUnowned<'local>,", "    _receiver: JObject<'local>,", "    request: JByteArray<'local>,",
      ") -> jbyteArray {", "    process_operation_output(", "        env,", "        request,",
      "        MAX_CODEC_PROTO_" + (json ? "JSON" : "MESSAGE") + "_BYTES,",
      "        rm_codec_process_operation" + (json ? "_json" : "") + ",", "    )", "}", "");
  }
  kotlin.pop();
  kotlin.push("}", "");
  return [
    ["crates/ffi/src/generated/jni.rs", rust.join("\n")],
    ["packages/kotlin/src/main/kotlin/me/really/codec/generated/ReallyMeCodecNative.kt", kotlin.join("\n")],
  ];
}
