// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { variants } from "./generate_cbor_views.mjs";

const sdk = "ReallyMeDeterministicCbor";
const value = sdk + "Value";
const key = sdk + "MapKey";
const entry = sdk + "MapEntry";

// Both profiles share the recursive union. DAG-CBOR only projects its text
// keys, while the deterministic profile also admits integer keys.
function factories(messages, dag) {
  const name = dag ? "ReallyMeDagCbor" : sdk;
  const swift = ["public enum " + name + " {"];
  const kotlin = ["public object " + name + " {"];
  function addSwift(method, args, body, result = value) {
    const throwing = body.includes("try ") ? " throws(ReallyMeCodecError)" : "";
    swift.push("    public static func " + method + "(" + args + ")" + throwing + " -> " + result + " {",
      "        " + body, "    }", "");
  }
  function addKotlin(method, args, body, result = value) {
    kotlin.push("    @JvmStatic", "    public fun " + method + "(" + args + "): " + result + " =",
      "        " + body, "");
  }
  for (const member of variants(messages, "Value")) {
    const { name: variant, tag, field } = member;
    if (tag === "integer") {
      for (const integer of variants(messages, "Integer")) {
        const negative = integer.tag === "negative";
        addSwift(integer.tag, "_ value: " + (negative ? "Int64" : integer.swift),
          negative ? ".integer(.negative(try ReallyMeDeterministicCborNegativeInteger(value)))" : ".integer(.unsigned(value))");
        const constructor = sdk + "Integer." + integer.name + (negative ? ".of" : "");
        addKotlin(integer.tag, "value: " + integer.kotlin, value + ".Integer(" + constructor + "(value))");
        if (!negative) {
          addKotlin("unsignedLong", "value: Long", "unsigned(checkedUnsigned(value))");
          if (!dag) addKotlin("unsignedDecimal", "value: String", "unsigned(checkedUnsigned(value))");
        }
      }
    } else if (tag === "map") {
      for (const memberKey of variants(messages, "MapKey")) {
        const text = memberKey.tag === "text";
        if (!text && dag) continue;
        const suffix = text ? "Text" : "Int";
        const arg = text ? "String" : "ULong";
        const build = text ? ".text(key)" : ".integer(.unsigned(key))";
        addSwift("map" + suffix, "_ entries: [(" + (text ? "String" : "UInt64") + ", " + value + ")]",
          ".map(entries.map { key, value in " + entry + "(key: " + build + ", value: value) })");
        const keyFn = sdk + "." + suffix.toLowerCase() + "Key";
        addKotlin("map" + suffix, "entries: List<Pair<" + arg + ", " + value + ">>",
          value + ".Map(entries.map { " + entry + "(" + keyFn + "(it.first), it.second) })");
        addKotlin(text ? "mapText" : "mapUnsignedLong", "entries: Map<" + (text ? "String" : "Long") + ", " + value + ">",
          value + ".Map(entries.map { " + entry + "(" + keyFn + "(" + (text ? "it.key" : "checkedUnsigned(it.key)") + "), it.value) })");
        if (!dag) {
          addSwift(suffix.toLowerCase() + "Key", "_ value: " + (text ? "String" : "UInt64"), build.replace("key", "value"), key);
          addKotlin(suffix.toLowerCase() + "Key", "value: " + arg,
            key + (text ? ".Text(value)" : ".Integer(" + sdk + "Integer.Unsigned(value))"), key);
          if (!text) {
            addSwift("intKey", "_ value: Int64",
              "try value >= 0 ? intKey(UInt64(value)) : .integer(.negative(ReallyMeDeterministicCborNegativeInteger(value)))", key);
            addKotlin("intKey", "value: Long",
              "if (value >= 0) intKey(value.toULong()) else " + key + ".Integer(" + sdk + "Integer.Negative.of(value))", key);
          }
        }
      }
      if (!dag) {
        addSwift("entry", "key: " + key + ", value: " + value, entry + "(key: key, value: value)", entry);
        addKotlin("entry", "key: " + key + ", value: " + value, entry + "(key, value)", entry);
      }
    } else {
      const arg = field ?? "value";
      const parameter = member.swift ? "(" + arg + ")" : "";
      addSwift(tag, member.swift ? "_ " + arg + ": " + member.swift : "", "." + tag + parameter);
      if (tag === "bytes") addSwift(tag, "_ value: Data", ".bytes(Array(value))");
      addKotlin(tag === "null" ? "nullValue" : tag, member.kotlin ? arg + ": " + member.kotlin : "",
        value + "." + variant + parameter);
    }
  }
  return { swift: swift.join("\n") + "}\n", kotlin: kotlin.join("\n") + "}\n" };
}

export function cborFactories(messages) {
  const common = factories(messages, false);
  const dag = factories(messages, true);
  return [
    ["packages/swift/Sources/ReallyMeCodec/Generated/CborFactories.swift",
      "import Foundation\n\n" + negativeInteger + common.swift + "\n" + dag.swift],
    ["packages/kotlin/src/main/kotlin/me/really/codec/generated/CborFactories.kt",
      "package me.really.codec\n\n" + common.kotlin + "\n" + dag.kotlin],
  ];
}

const negativeInteger = `public struct ReallyMeDeterministicCborNegativeInteger:
    Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable
{
    public let value: Int64

    public init(_ value: Int64) throws(ReallyMeCodecError) {
        guard value < 0 else {
            throw ReallyMeCodecError.invalidInput
        }
        self.value = value
    }

    init(providerValue value: Int64) throws(ReallyMeCodecError) {
        guard value < 0 else {
            throw ReallyMeCodecError.providerFailure
        }
        self.value = value
    }

    public var description: String {
        "ReallyMeDeterministicCborNegativeInteger(<redacted>)"
    }

    public var debugDescription: String {
        description
    }

    public var customMirror: Mirror { Mirror(self, children: []) }
}

`;
