// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::generated::proto::reallyme::codec::v1::{
    CodecDerErrorReason, CodecErrorReason, CodecGeneralCborErrorReason, CodecTlvErrorReason,
};

include!("generated/errors.rs");

impl CodecWireError {
    #[must_use]
    pub(crate) const fn known_good(branch: CodecWireErrorBranch, reason: CodecErrorReason) -> Self {
        Self {
            branch,
            reason,
            origin: error_origin(branch, reason),
            detail: ErrorDetail::None,
        }
    }

    fn classify_general_cbor_reason(reason: CodecGeneralCborErrorReason) -> Self {
        use CodecGeneralCborErrorReason as Detail;
        let (branch, shared) = match reason {
            Detail::CODEC_GENERAL_CBOR_ERROR_REASON_UNSPECIFIED => return Self::internal(),
            Detail::InputLimit
            | Detail::OutputLimit
            | Detail::DepthLimit
            | Detail::NodeLimit
            | Detail::EntryLimit
            | Detail::ByteStringLimit
            | Detail::TextLimit
            | Detail::WorkLimit
            | Detail::ContainerExceedsInput => (
                CodecWireErrorBranch::Boundary,
                CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_RESOURCE_LIMIT_EXCEEDED,
            ),
            Detail::ArithmeticOverflow | Detail::AllocationFailure => (
                CodecWireErrorBranch::Backend,
                CodecErrorReason::CODEC_ERROR_REASON_BACKEND_INTERNAL,
            ),
            Detail::InvalidLimit | Detail::UnsupportedPolicy => (
                CodecWireErrorBranch::Boundary,
                CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_MALFORMED_PROTOBUF,
            ),
            Detail::NonPreferredArgument => (
                CodecWireErrorBranch::Canonicalization,
                CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_NON_CANONICAL_CBOR,
            ),
            Detail::NonPreferredFloat => (
                CodecWireErrorBranch::Canonicalization,
                CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_NON_CANONICAL_CBOR,
            ),
            Detail::DuplicateMapKey => (
                CodecWireErrorBranch::Canonicalization,
                CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_DUPLICATE_CBOR_MAP_KEY,
            ),
            Detail::MapKeyOrder => (
                CodecWireErrorBranch::Canonicalization,
                CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_CBOR_MAP_KEYS_OUT_OF_ORDER,
            ),
            Detail::TrailingData => (
                CodecWireErrorBranch::Canonicalization,
                CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_CBOR_TRAILING_BYTES,
            ),
            Detail::EmptyInput
            | Detail::Truncated
            | Detail::ReservedAdditionalInformation
            | Detail::InvalidIndefiniteArgument
            | Detail::UnexpectedBreak
            | Detail::InvalidSimpleValue
            | Detail::InvalidChunk
            | Detail::IndefiniteNotAllowed
            | Detail::FloatNotAllowed
            | Detail::NonFiniteFloat
            | Detail::InvalidUtf8
            | Detail::WrongType
            | Detail::WrongTag
            | Detail::EmptyEmbeddedItem
            | Detail::NonContiguousString => (
                CodecWireErrorBranch::Canonicalization,
                CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_INVALID_CBOR,
            ),
        };
        let mut error = Self::known_good(branch, shared);
        error.detail = ErrorDetail::GeneralCbor(reason);
        error
    }

    /// Map a generated DER reason to its stable category and origin.
    #[must_use]
    fn classify_der_reason(reason: CodecDerErrorReason) -> Self {
        use CodecDerErrorReason as Detail;
        let (branch, shared) = match reason {
            Detail::CODEC_DER_ERROR_REASON_UNSPECIFIED => return Self::internal(),
            Detail::InputTooLarge
            | Detail::NestingTooDeep
            | Detail::TooManyElements
            | Detail::IntegerTooLarge => (
                CodecWireErrorBranch::Boundary,
                CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_RESOURCE_LIMIT_EXCEEDED,
            ),
            Detail::ArithmeticOverflow | Detail::AllocationFailure => (
                CodecWireErrorBranch::Backend,
                CodecErrorReason::CODEC_ERROR_REASON_BACKEND_INTERNAL,
            ),
            Detail::InvalidLimits => (
                CodecWireErrorBranch::Boundary,
                CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_MALFORMED_PROTOBUF,
            ),
            Detail::EmptyInput
            | Detail::TruncatedInput
            | Detail::IndefiniteLength
            | Detail::NonCanonicalEncoding
            | Detail::InvalidInteger
            | Detail::InvalidTag
            | Detail::UnexpectedTag
            | Detail::InvalidLength
            | Detail::InvalidValue
            | Detail::TrailingData
            | Detail::SetOrdering => (
                CodecWireErrorBranch::Canonicalization,
                CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_INVALID_DER,
            ),
        };
        let mut error = Self::known_good(branch, shared);
        error.detail = ErrorDetail::Der(reason);
        error
    }

    /// Map every schema-defined TLV reason to its category and explicit origin.
    #[must_use]
    fn classify_tlv_reason(reason: CodecTlvErrorReason) -> Self {
        use CodecTlvErrorReason as Detail;
        let (branch, shared) = match reason {
            Detail::CODEC_TLV_ERROR_REASON_UNSPECIFIED => return Self::internal(),
            Detail::InputLimit | Detail::IdentifierLimit | Detail::LengthLimit => (
                CodecWireErrorBranch::Boundary,
                CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_RESOURCE_LIMIT_EXCEEDED,
            ),
            Detail::InvalidProfile | Detail::InvalidLimits => (
                CodecWireErrorBranch::Boundary,
                CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_MALFORMED_PROTOBUF,
            ),
            Detail::ArithmeticOverflow => (
                CodecWireErrorBranch::Backend,
                CodecErrorReason::CODEC_ERROR_REASON_BACKEND_INTERNAL,
            ),
            Detail::EmptyInput
            | Detail::TruncatedIdentifier
            | Detail::TruncatedLength
            | Detail::TruncatedValue
            | Detail::UnsupportedIndefiniteLength
            | Detail::NoncanonicalIdentifier
            | Detail::NoncanonicalLength
            | Detail::TrailingData
            | Detail::InvalidLength
            | Detail::InvalidIdentifier => (
                CodecWireErrorBranch::Canonicalization,
                CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_INVALID_TLV,
            ),
        };
        let mut error = Self::known_good(branch, shared);
        error.detail = ErrorDetail::Tlv(reason);
        error
    }
}

const fn error_origin(
    branch: CodecWireErrorBranch,
    reason: CodecErrorReason,
) -> CodecWireErrorOrigin {
    match (branch, reason) {
        (CodecWireErrorBranch::Backend, _)
        | (
            CodecWireErrorBranch::BaseEncoding,
            CodecErrorReason::CODEC_ERROR_REASON_BASE_LENGTH_OVERFLOW
            | CodecErrorReason::CODEC_ERROR_REASON_BASE_ALLOCATION_FAILURE,
        )
        | (
            CodecWireErrorBranch::Canonicalization,
            CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_INTERNAL
            | CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_JSON_ALLOCATION_FAILURE
            | CodecErrorReason::CODEC_ERROR_REASON_CANONICAL_JSON_ARITHMETIC_OVERFLOW,
        ) => CodecWireErrorOrigin::Provider,
        _ => CodecWireErrorOrigin::Caller,
    }
}

pub(crate) fn malformed_protobuf_error() -> CodecWireError {
    CodecWireError::malformed_protobuf()
}

pub(crate) fn malformed_json_error() -> CodecWireError {
    CodecWireError::known_good(
        CodecWireErrorBranch::Boundary,
        CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_MALFORMED_JSON,
    )
}

pub(crate) fn resource_limit_error() -> CodecWireError {
    CodecWireError::known_good(
        CodecWireErrorBranch::Boundary,
        CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_RESOURCE_LIMIT_EXCEEDED,
    )
}
