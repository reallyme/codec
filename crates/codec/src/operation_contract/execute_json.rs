// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use codec_proto::generated::proto::reallyme::codec::v1::{
    codec_api_operation_request::Operation, codec_api_operation_result::Result as OperationResult,
    codec_json_value::Kind, CodecErrorReason, CodecJsonMember, CodecJsonValue,
};
use codec_proto::{CodecWireError, CodecWireErrorBranch};

// Match Buffa's wire repeated-element memory quota so any wire-emitted
// CodecJsonDecodeResult remains decodable by decode_protobuf.
const MAX_WIRE_ELEMENT_MEMORY_BYTES: usize = codec_proto::MAX_CODEC_PROTO_ELEMENT_MEMORY_BYTES;

pub(super) fn execute(operation: &mut Operation) -> Result<OperationResult, CodecWireError> {
    match operation {
        Operation::JsonDecode(request) => {
            let result = crate::json::decode(&request.encoded, request.limits.as_option())
                .map_err(|error| {
                    super::wire_error(CodecWireErrorBranch::Canonicalization, error.reason())
                })?;
            if let Some(root) = result.value.as_option() {
                let mut used = 0_usize;
                account_wire_elements(root, &mut used)?;
            }
            Ok(OperationResult::JsonDecode(Box::new(result)))
        }
        _ => Err(super::malformed_request_wire_error()),
    }
}

fn account_wire_elements(value: &CodecJsonValue, used: &mut usize) -> Result<(), CodecWireError> {
    match value.kind.as_ref() {
        Some(Kind::ArrayValue(array)) => {
            charge_elements(
                used,
                array.values.len(),
                core::mem::size_of::<CodecJsonValue>(),
            )?;
            for item in &array.values {
                account_wire_elements(item, used)?;
            }
        }
        Some(Kind::ObjectValue(object)) => {
            charge_elements(
                used,
                object.members.len(),
                core::mem::size_of::<CodecJsonMember>(),
            )?;
            for member in &object.members {
                if let Some(child) = member.value.as_option() {
                    account_wire_elements(child, used)?;
                }
            }
        }
        _ => {}
    }
    Ok(())
}

fn charge_elements(used: &mut usize, count: usize, elem_size: usize) -> Result<(), CodecWireError> {
    let added = count
        .checked_mul(elem_size)
        .ok_or_else(resource_limit_error)?;
    *used = used.checked_add(added).ok_or_else(resource_limit_error)?;
    if *used > MAX_WIRE_ELEMENT_MEMORY_BYTES {
        return Err(resource_limit_error());
    }
    Ok(())
}

fn resource_limit_error() -> CodecWireError {
    super::wire_error(
        CodecWireErrorBranch::Boundary,
        CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_RESOURCE_LIMIT_EXCEEDED,
    )
}
