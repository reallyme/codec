// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use buffa::Message;
use codec_cbor::MAX_DETERMINISTIC_CBOR_OUTPUT_LEN;
use codec_proto::generated::proto::reallyme::codec::v1::{
    __buffa::oneof::codec_api_error, codec_api_operation_response, codec_api_operation_result,
    CodecDagCborVerifyCidRequest, CodecDeterministicCborDecodeRequest,
    CodecDeterministicCborEncodeRequest, CodecErrorOrigin, CodecMulticodecLookupPrefixRequest,
    CodecMulticodecPrefixForNameRequest, CodecMulticodecTableRequest, CodecMultikeyParseRequest,
    CodecPemDecodeRequest,
};
use codec_proto::CodecWireErrorOrigin;

fn table_request() -> CodecApiOperationRequest {
    CodecApiOperationRequest {
        operation: Some(CodecApiOperation::MulticodecTable(Box::new(
            CodecMulticodecTableRequest {

            },
        ))),

    }
}
