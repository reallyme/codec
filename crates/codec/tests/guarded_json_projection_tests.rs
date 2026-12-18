// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Generated ProtoJSON rejects invalid message shapes and unknown fields.

#![cfg(feature = "json")]

use codec_proto::decode_json;
use codec_proto::generated::proto::reallyme::codec::v1::CodecTextResult;

#[test]
fn generated_proto_json_rejects_mismatched_shapes_and_unknown_fields() {
    for input in [
        "true",
        "0",
        "-1",
        "1.25",
        r#""text""#,
        "[]",
        "[1]",
        r#"{"x":1}"#,
        r#"{"value":true}"#,
        r#"{"value":1}"#,
        r#"{"value":[]}"#,
        r#"{"value":{}}"#,
        r#"{"value":"a","value":"b"}"#,
        r#"{"value":"a"} {}"#,
    ] {
        assert!(decode_json::<CodecTextResult>(input.as_bytes()).is_err());
    }
    for input in ["{}", r#"{"value":"text"}"#, r#"{"value":"a\u0000b"}"#] {
        assert!(decode_json::<CodecTextResult>(input.as_bytes()).is_ok());
    }
}
