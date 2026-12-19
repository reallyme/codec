// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

fn process_dag_cbor_encode<P: buffa::ProtoBox<CodecDeterministicCborValue>>(
    value: &mut buffa::MessageField<CodecDeterministicCborValue, P>,
) -> Result<CodecDagCborEncodeResult, CodecWireError> {
    let Some(proto_value) = value.as_option() else {
        return Err(malformed_request_wire_error());
    };
    let mut limits = DeterministicProtoLimits::default();
    validate_dag_cbor_proto_value(proto_value, 0, &mut limits)?;
    let value = Zeroizing::new(dag_cbor_value_from_field(value)?);
    let mut encoded = encode_dag_cbor_value(&value).map_err(dag_cbor_cbor_wire_error)?;
    Ok(CodecDagCborEncodeResult {
        encoded: core::mem::take(&mut *encoded).into(),
    })
}

fn process_dag_cbor_decode(encoded: &[u8]) -> Result<CodecDagCborDecodeResult, CodecWireError> {
    let mut value = decode_dag_cbor_value(encoded).map_err(dag_cbor_cbor_wire_error)?;
    Ok(CodecDagCborDecodeResult {
        value: buffa::MessageField::some(dag_cbor_value_proto(core::mem::replace(
            &mut *value,
            CborValue::Null,
        ))?),
    })
}

const HARD_MAX_WIRE_PEM_INPUT_LEN: usize = 16 * 1024 * 1024;
const HARD_MAX_WIRE_PEM_DER_LEN: usize = 16 * 1024 * 1024;

fn bounded_pem_option_limit(
    value: u32,
    default: usize,
    hard_max: usize,
) -> Result<usize, CodecWireError> {
    let limit = option_limit(value, default)?;
    if limit > hard_max {
        return Err(wire_error(
            CodecWireErrorBranch::Pem,
            CodecErrorReason::CODEC_ERROR_REASON_PEM_INVALID_OPTIONS,
        ));
    }
    Ok(limit)
}

fn process_pem_decode(
    pem: &[u8],
    options: Option<&CodecPemDecodeOptions>,
) -> Result<CodecPemDecodeResult, CodecWireError> {
    let input = core::str::from_utf8(pem).map_err(|_| {
        wire_error(
            CodecWireErrorBranch::Pem,
            CodecErrorReason::CODEC_ERROR_REASON_PEM_INVALID_BODY,
        )
    })?;
    let defaults = PemDecodePolicy::default();
    let mut labels = Vec::new();
    if let Some(options) = options {
        if options.allowed_labels.len() > MAX_PEM_ALLOWED_LABELS {
            return Err(pem_label_limit_error());
        }
        labels
            .try_reserve(options.allowed_labels.len())
            .map_err(|_| internal_wire_error())?;
        for label in &options.allowed_labels {
            labels.push(pem_label(*label)?);
        }
    }
    let allowed_labels = if labels.is_empty() {
        defaults.allowed_labels
    } else {
        labels.as_slice()
    };
    let max_input_len = bounded_pem_option_limit(
        options.map_or(0, |value| value.max_input_len),
        defaults.max_input_len,
        HARD_MAX_WIRE_PEM_INPUT_LEN,
    )?;
    let max_der_len = bounded_pem_option_limit(
        options.map_or(0, |value| value.max_der_len),
        defaults.max_der_len,
        HARD_MAX_WIRE_PEM_DER_LEN,
    )?;
    let decoded = decode_pem(
        input,
        PemDecodePolicy {
            allowed_labels,
            max_input_len,
            max_der_len,
        },
    )
    .map_err(pem_boundary_error)?;
    pem_decode_result_proto(decoded)
}

fn process_pem_encode(
    label: EnumValue<CodecPemLabel>,
    der: &[u8],
    options: Option<&CodecPemEncodeOptions>,
) -> Result<CodecPemEncodeResult, CodecWireError> {
    let defaults = PemEncodeOptions::default();
    let max_der_len = bounded_pem_option_limit(
        options.map_or(0, |value| value.max_der_len),
        defaults.max_der_len,
        HARD_MAX_WIRE_PEM_DER_LEN,
    )?;
    let line_width = option_limit(options.map_or(0, |value| value.line_width), defaults.line_width)?;
    if !(1..=76).contains(&line_width) {
        return Err(wire_error(
            CodecWireErrorBranch::Pem,
            CodecErrorReason::CODEC_ERROR_REASON_PEM_INVALID_OPTIONS,
        ));
    }
    let configured_line_ending = options
        .map(|value| value.line_ending.as_known().ok_or_else(malformed_request_wire_error))
        .transpose()?;
    let line_ending = match configured_line_ending {
        None | Some(CodecPemLineEnding::CODEC_PEM_LINE_ENDING_UNSPECIFIED) => defaults.line_ending,
        Some(CodecPemLineEnding::CODEC_PEM_LINE_ENDING_LF) => PemLineEnding::Lf,
        Some(CodecPemLineEnding::CODEC_PEM_LINE_ENDING_CRLF) => PemLineEnding::Crlf,
    };
    let label = pem_label(label)?;
    let options = PemEncodeOptions {
        max_der_len,
        line_width,
        line_ending,
    };
    let output_length = preflight_pem_encoded_length(label, der.len(), options)
        .map_err(|error| pem_boundary_error(match error {
            codec_pem::PemError::DerTooLarge => PemOperationError::DerTooLarge,
            codec_pem::PemError::EmptyDer => PemOperationError::EmptyDer,
            _ => PemOperationError::InvalidPolicy,
        }))?;
    // The wider TLV transport ceiling does not increase this operation's
    // existing limit on serialized PEM output.
    let max_pem_bytes = codec_proto::MAX_CODEC_PROTO_STRUCTURED_MESSAGE_BYTES
        .checked_sub(128)
        .ok_or_else(internal_wire_error)?;
    if output_length > max_pem_bytes {
        return Err(wire_error(
            CodecWireErrorBranch::Boundary,
            CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_RESOURCE_LIMIT_EXCEEDED,
        ));
    }
    let encoded = encode_pem(label, der, options)
    .map_err(pem_boundary_error)?;
    Ok(pem_encode_result_proto(encoded))
}

fn pem_encode_result_proto(encoded: EncodedPem) -> CodecPemEncodeResult {
    CodecPemEncodeResult {
        pem: encoded.into_bytes().into(),

    }
}

fn process_deterministic_cbor_encode<P: buffa::ProtoBox<CodecDeterministicCborValue>>(
    value: &mut buffa::MessageField<CodecDeterministicCborValue, P>,
) -> Result<CodecDeterministicCborEncodeResult, CodecWireError> {
    let Some(proto_value) = value.as_option() else {
        return Err(malformed_request_wire_error());
    };
    let mut limits = DeterministicProtoLimits::default();
    validate_deterministic_value(proto_value, 0, &mut limits)?;
    let value = deterministic_value_from_field(value)?;
    let mut encoded =
        encode_deterministic_cbor_value(&value).map_err(deterministic_cbor_wire_error)?;
    Ok(CodecDeterministicCborEncodeResult {
        encoded: core::mem::take(&mut *encoded).into(),
    })
}
