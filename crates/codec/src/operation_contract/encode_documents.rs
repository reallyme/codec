// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

fn deterministic_value_proto(
    mut value: DeterministicCborValue,
) -> Result<CodecDeterministicCborValue, CodecWireError> {
    let value = match &mut value {
        DeterministicCborValue::Null => CodecDeterministicCborNull {}.into(),
        DeterministicCborValue::Bool(flag) => CodecDeterministicCborBool { value: *flag }.into(),
        DeterministicCborValue::Integer(integer) => deterministic_integer_proto(integer)?.into(),
        DeterministicCborValue::Text(text) => CodecDeterministicCborText {
            value: core::mem::take(text).into(),
        }
        .into(),
        DeterministicCborValue::Bytes(bytes) => CodecDeterministicCborBytes {
            value: core::mem::take(bytes).into(),
        }
        .into(),
        DeterministicCborValue::Array(values) => {
            let owned = core::mem::take(values);
            let mut proto_values = try_deterministic_vec(owned.len())?;
            for item in owned {
                proto_values.push(deterministic_value_proto(item)?);
            }
            CodecDeterministicCborArray {
                values: proto_values.into(),
            }
            .into()
        }
        DeterministicCborValue::Map(entries) => {
            let owned = core::mem::take(entries);
            let mut proto_entries = try_deterministic_vec(owned.len())?;
            for entry in owned {
                let (key, item) = entry.into_parts();
                proto_entries.push(CodecDeterministicCborMapEntry {
                    key: buffa::MessageField::some(deterministic_key_proto(key)?),
                    value: buffa::MessageField::some(deterministic_value_proto(item)?),
                });
            }
            CodecDeterministicCborMap {
                entries: proto_entries.into(),
            }
            .into()
        }
        _ => return Err(internal_wire_error()),
    };

    Ok(CodecDeterministicCborValue { value: Some(value) })
}

fn deterministic_integer_proto(
    value: &DeterministicCborInteger,
) -> Result<CodecDeterministicCborInteger, CodecWireError> {
    let value = match value {
        DeterministicCborInteger::Unsigned(value) => {
            CodecDeterministicCborUnsignedInteger { value: *value }.into()
        }
        DeterministicCborInteger::Negative(value) => CodecDeterministicCborNegativeInteger {
            value: value.value(),
        }
        .into(),
        _ => return Err(internal_wire_error()),
    };
    Ok(CodecDeterministicCborInteger { value: Some(value) })
}

fn deterministic_key_proto(
    mut value: DeterministicCborMapKey,
) -> Result<CodecDeterministicCborMapKey, CodecWireError> {
    let key = match &mut value {
        DeterministicCborMapKey::Integer(integer) => deterministic_integer_proto(integer)?.into(),
        DeterministicCborMapKey::Text(text) => CodecDeterministicCborText {
            value: core::mem::take(text).into(),
        }
        .into(),
        _ => return Err(internal_wire_error()),
    };
    Ok(CodecDeterministicCborMapKey { key: Some(key) })
}

fn dag_cbor_value_proto(
    mut value: CborValue,
) -> Result<CodecDeterministicCborValue, CodecWireError> {
    let value = match &mut value {
        CborValue::Null => CodecDeterministicCborNull {}.into(),
        CborValue::Bool(flag) => CodecDeterministicCborBool { value: *flag }.into(),
        CborValue::Int(integer) => dag_cbor_integer_proto(*integer).into(),
        CborValue::String(text) => CodecDeterministicCborText {
            value: core::mem::take(text).into(),
        }
        .into(),
        CborValue::Bytes(bytes) => CodecDeterministicCborBytes {
            value: core::mem::take(bytes).into(),
        }
        .into(),
        CborValue::Array(values) => {
            let owned = core::mem::take(values);
            let mut proto_values = try_deterministic_vec(owned.len())?;
            for item in owned {
                proto_values.push(dag_cbor_value_proto(item)?);
            }
            CodecDeterministicCborArray {
                values: proto_values.into(),
            }
            .into()
        }
        CborValue::Map(entries) => {
            // Keep remaining String keys inside a Zeroizing owner so any early
            // reservation or recursive conversion error wipes unwiped keys.
            let mut owned = Zeroizing::new(core::mem::take(entries));
            let mut proto_entries = try_deterministic_vec(owned.len())?;
            for (key, item) in owned.iter_mut() {
                proto_entries.push(CodecDeterministicCborMapEntry {
                    key: buffa::MessageField::some(dag_cbor_key_proto(core::mem::take(key))),
                    value: buffa::MessageField::some(dag_cbor_value_proto(core::mem::replace(
                        item,
                        CborValue::Null,
                    ))?),
                });
            }
            CodecDeterministicCborMap {
                entries: proto_entries.into(),
            }
            .into()
        }
        _ => return Err(internal_wire_error()),
    };

    Ok(CodecDeterministicCborValue { value: Some(value) })
}

fn dag_cbor_integer_proto(value: i64) -> CodecDeterministicCborInteger {
    let value = if value >= 0 {
        CodecDeterministicCborUnsignedInteger {
            value: value.unsigned_abs(),
        }
        .into()
    } else {
        CodecDeterministicCborNegativeInteger { value }.into()
    };
    CodecDeterministicCborInteger { value: Some(value) }
}

fn dag_cbor_key_proto(value: String) -> CodecDeterministicCborMapKey {
    CodecDeterministicCborMapKey {
        key: Some(
            CodecDeterministicCborText {
                value: value.into(),
            }
            .into(),
        ),
    }
}
