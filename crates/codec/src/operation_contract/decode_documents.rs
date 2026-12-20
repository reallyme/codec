// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

fn process_deterministic_cbor_decode(
    encoded: &[u8],
) -> Result<CodecDeterministicCborDecodeResult, CodecWireError> {
    let value = decode_deterministic_cbor_value(encoded).map_err(deterministic_cbor_wire_error)?;
    Ok(CodecDeterministicCborDecodeResult {
        value: buffa::MessageField::some(deterministic_value_proto(value)?),
    })
}

fn take_secret_string(value: &mut codec_proto::guarded::SecretString) -> String {
    let mut owned = core::mem::take(value).into_zeroizing();
    core::mem::take(&mut *owned)
}

fn take_secret_bytes(value: &mut codec_proto::guarded::SecretBytes) -> Vec<u8> {
    let mut owned = core::mem::take(value).into_zeroizing();
    core::mem::take(&mut *owned)
}

fn deterministic_value_from_field<P: buffa::ProtoBox<CodecDeterministicCborValue>>(
    field: &mut buffa::MessageField<CodecDeterministicCborValue, P>,
) -> Result<DeterministicCborValue, CodecWireError> {
    let Some(mut value) = field.take() else {
        return Err(malformed_request_wire_error());
    };
    deterministic_value_from_proto(&mut value)
}

fn deterministic_value_from_proto(
    value: &mut CodecDeterministicCborValue,
) -> Result<DeterministicCborValue, CodecWireError> {
    match value.value.as_mut() {
        Some(codec_deterministic_cbor_value::Value::NullValue(_)) => {
            Ok(DeterministicCborValue::Null)
        }
        Some(codec_deterministic_cbor_value::Value::BoolValue(value)) => {
            Ok(DeterministicCborValue::Bool(value.value))
        }
        Some(codec_deterministic_cbor_value::Value::IntegerValue(value)) => Ok(
            DeterministicCborValue::Integer(deterministic_integer_from_proto(value)?),
        ),
        Some(codec_deterministic_cbor_value::Value::TextValue(value)) => Ok(
            DeterministicCborValue::Text(take_secret_string(&mut value.value)),
        ),
        Some(codec_deterministic_cbor_value::Value::BytesValue(value)) => Ok(
            DeterministicCborValue::Bytes(take_secret_bytes(&mut value.value)),
        ),
        Some(codec_deterministic_cbor_value::Value::ArrayValue(value)) => {
            let mut values = try_deterministic_vec(value.values.len())?;
            for child in &mut value.values {
                values.push(deterministic_value_from_proto(child)?);
            }
            Ok(DeterministicCborValue::Array(values))
        }
        Some(codec_deterministic_cbor_value::Value::MapValue(value)) => {
            let mut entries = try_deterministic_vec(value.entries.len())?;
            for entry in &mut value.entries {
                entries.push(DeterministicCborMapEntry::new(
                    deterministic_key_from_field(&mut entry.key)?,
                    deterministic_value_from_field(&mut entry.value)?,
                ));
            }
            Ok(DeterministicCborValue::Map(entries))
        }
        None => Err(malformed_request_wire_error()),
    }
}

fn dag_cbor_value_from_field<P: buffa::ProtoBox<CodecDeterministicCborValue>>(
    field: &mut buffa::MessageField<CodecDeterministicCborValue, P>,
) -> Result<CborValue, CodecWireError> {
    let Some(mut value) = field.take() else {
        return Err(malformed_request_wire_error());
    };
    dag_cbor_value_from_proto(&mut value)
}

fn dag_cbor_value_from_proto(
    value: &mut CodecDeterministicCborValue,
) -> Result<CborValue, CodecWireError> {
    match value.value.as_mut() {
        Some(codec_deterministic_cbor_value::Value::NullValue(_)) => Ok(CborValue::Null),
        Some(codec_deterministic_cbor_value::Value::BoolValue(value)) => {
            Ok(CborValue::Bool(value.value))
        }
        Some(codec_deterministic_cbor_value::Value::IntegerValue(value)) => {
            Ok(CborValue::Int(dag_cbor_i64_from_proto(value)?))
        }
        Some(codec_deterministic_cbor_value::Value::TextValue(value)) => {
            Ok(CborValue::String(take_secret_string(&mut value.value)))
        }
        Some(codec_deterministic_cbor_value::Value::BytesValue(value)) => {
            Ok(CborValue::Bytes(take_secret_bytes(&mut value.value)))
        }
        Some(codec_deterministic_cbor_value::Value::ArrayValue(value)) => {
            let mut values = Zeroizing::new(try_deterministic_vec(value.values.len())?);
            for child in &mut value.values {
                values.push(dag_cbor_value_from_proto(child)?);
            }
            Ok(CborValue::Array(core::mem::take(&mut *values)))
        }
        Some(codec_deterministic_cbor_value::Value::MapValue(value)) => {
            let mut entries = Zeroizing::new(try_deterministic_vec(value.entries.len())?);
            for entry in &mut value.entries {
                let mut key = Zeroizing::new(dag_cbor_key_from_field(&mut entry.key)?);
                let value = dag_cbor_value_from_field(&mut entry.value)?;
                entries.push((core::mem::take(&mut *key), value));
            }
            Ok(CborValue::Map(core::mem::take(&mut *entries)))
        }
        None => Err(malformed_request_wire_error()),
    }
}

fn dag_cbor_i64_from_proto(value: &CodecDeterministicCborInteger) -> Result<i64, CodecWireError> {
    match value.value.as_ref() {
        Some(codec_deterministic_cbor_integer::Value::UnsignedValue(value)) => {
            i64::try_from(value.value).map_err(|_| malformed_request_wire_error())
        }
        Some(codec_deterministic_cbor_integer::Value::NegativeValue(value)) => {
            if value.value < 0 {
                Ok(value.value)
            } else {
                Err(malformed_request_wire_error())
            }
        }
        None => Err(malformed_request_wire_error()),
    }
}

fn dag_cbor_key_from_field<P: buffa::ProtoBox<CodecDeterministicCborMapKey>>(
    field: &mut buffa::MessageField<CodecDeterministicCborMapKey, P>,
) -> Result<String, CodecWireError> {
    let Some(mut value) = field.take() else {
        return Err(malformed_request_wire_error());
    };
    match value.key.as_mut() {
        Some(codec_deterministic_cbor_map_key::Key::TextKey(value)) => {
            Ok(take_secret_string(&mut value.value))
        }
        Some(codec_deterministic_cbor_map_key::Key::IntegerKey(_)) => {
            Err(malformed_request_wire_error())
        }
        None => Err(malformed_request_wire_error()),
    }
}

fn deterministic_integer_from_proto(
    value: &CodecDeterministicCborInteger,
) -> Result<DeterministicCborInteger, CodecWireError> {
    match value.value.as_ref() {
        Some(codec_deterministic_cbor_integer::Value::UnsignedValue(value)) => {
            Ok(DeterministicCborInteger::unsigned(value.value))
        }
        Some(codec_deterministic_cbor_integer::Value::NegativeValue(value)) => {
            DeterministicCborInteger::negative(value.value)
                .map_err(|error| deterministic_cbor_wire_error(DeterministicCborError::from(error)))
        }
        None => Err(malformed_request_wire_error()),
    }
}

fn deterministic_key_from_field<P: buffa::ProtoBox<CodecDeterministicCborMapKey>>(
    field: &mut buffa::MessageField<CodecDeterministicCborMapKey, P>,
) -> Result<DeterministicCborMapKey, CodecWireError> {
    let Some(mut value) = field.take() else {
        return Err(malformed_request_wire_error());
    };
    match value.key.as_mut() {
        Some(codec_deterministic_cbor_map_key::Key::IntegerKey(value)) => Ok(
            DeterministicCborMapKey::Integer(deterministic_integer_from_proto(value)?),
        ),
        Some(codec_deterministic_cbor_map_key::Key::TextKey(value)) => Ok(
            DeterministicCborMapKey::text(take_secret_string(&mut value.value)),
        ),
        None => Err(malformed_request_wire_error()),
    }
}
