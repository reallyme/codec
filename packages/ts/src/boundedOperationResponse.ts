// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  CodecBoundaryErrorSchema,
  CodecErrorOrigin,
  CodecErrorReason,
  CodecApiErrorSchema,
  CodecApiOperationResponseSchema,
} from "./proto/generated/reallyme/codec/v1/codec_pb.js";
import { create, toBinary } from "@bufbuild/protobuf";

export const resourceLimitOperationResponse = (): Uint8Array =>
  toBinary(
    CodecApiOperationResponseSchema,
    create(CodecApiOperationResponseSchema, {
      outcome: {
        case: "error",
        value: create(CodecApiErrorSchema, {
          error: {
            case: "boundary",
            value: create(CodecBoundaryErrorSchema, {
              reason: CodecErrorReason.BOUNDARY_RESOURCE_LIMIT_EXCEEDED,
            }),
          },
          origin: CodecErrorOrigin.CALLER,
        }),
      },
    }),
  );
