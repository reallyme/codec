// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

import { enumMembers, viewFields } from "./read_codec_descriptors.mjs";

export function wireErrors(file, messages, upperCamel) {
  const api = messages.get("CodecApiError");
  const origins = enumMembers(file, "CodecErrorOrigin").filter(({ number }) => number !== 0)
    .map(({ identifier }) => ({ identifier, name: upperCamel(identifier.replace(/^CODEC_ERROR_ORIGIN_/u, "")) }));
  if (api.oneofDecl.length !== 1 || api.oneofDecl[0].name !== "error" ||
      !api.field.some((field) => field.number === 100 && field.name === "origin" &&
        field.typeName === ".reallyme.codec.v1.CodecErrorOrigin")) throw new TypeError("invalid error envelope");
  const base = [];
  const detailed = [];
  for (const { name, number, typeName, ...field } of api.field) {
    if (name === "origin") continue;
    const variant = upperCamel(name);
    const type = "Codec" + variant + "Error";
    const fields = viewFields(messages, type);
    if (field.oneofIndex !== 0 || typeName !== ".reallyme.codec.v1." + type ||
        fields[0].join() !== "reason,CodecErrorReason") throw new TypeError("invalid error branch");
    if (fields.length === 1) base.push({ number, variant, type });
    else if (fields.length === 2 && fields[1].join() === "detail," + type + "Reason") {
      detailed.push({ name, variant, type });
    } else throw new TypeError("invalid error detail");
  }
  // The first six error tags own the corresponding hundred-wide reason bands.
  const reasons = enumMembers(file, "CodecErrorReason").filter(({ number }) => number !== 0);
  const categories = reasons.map(({ identifier, number }) => {
    const branch = base.find((item) => item.number === Math.floor(number / 100));
    if (!branch) throw new TypeError("unassigned reason band");
    return `        CodecErrorReason::${identifier} => CodecWireErrorBranch::${branch.variant},`;
  });
  function closedEnum(name, list) {
    return `/// Validated ${name} without the unspecified sentinel.
#[derive(Debug, Clone, Copy, Eq, PartialEq)]
#[non_exhaustive]
pub enum ${name} {
${list.map((item) => "    /// " + item + ".\n    " + item + ",").join("\n")}
}
`;
  }
  return `${closedEnum("CodecWireErrorBranch", base.map(({ variant }) => variant))}
${closedEnum("CodecWireErrorOrigin", origins.map(({ name }) => name))}
/// Validated classification with a schema-defined optional detail.
#[derive(Debug, Clone, Copy, Eq, thiserror::Error, PartialEq)]
#[error("codec wire boundary error")]
pub struct CodecWireError {
    branch: CodecWireErrorBranch,
    reason: CodecErrorReason,
    origin: CodecWireErrorOrigin,
    detail: ErrorDetail,
}

#[derive(Debug, Clone, Copy, Eq, PartialEq)]
enum ErrorDetail {
    None,
${detailed.map(({ variant, type }) => `    ${variant}(${type}Reason),`).join("\n")}
}

/// Rejected construction of an inconsistent error envelope.
#[derive(Debug, Clone, Copy, Eq, thiserror::Error, PartialEq)]
#[non_exhaustive]
pub enum CodecWireErrorConstructionError {
    /// The reason is unspecified or belongs to another branch.
    #[error("codec error reason does not belong to the selected branch")]
    BranchReasonMismatch,
}

/// A result with a validated codec failure.
pub type CodecWireResult<T> = Result<T, CodecWireError>;

impl CodecWireError {
${["branch", "reason", "origin"].map((name) => `    /// Read the validated ${name}.
    #[must_use]
    pub const fn ${name}(self) -> ${name === "reason" ? "CodecErrorReason" : "CodecWireError" + upperCamel(name)} {
        self.${name}
    }
`).join("\n")}
    /// Validate the reason against the selected branch before assigning origin.
    pub fn try_new(
        branch: CodecWireErrorBranch,
        reason: CodecErrorReason,
    ) -> Result<Self, CodecWireErrorConstructionError> {
        let expected = match reason {
            CodecErrorReason::CODEC_ERROR_REASON_UNSPECIFIED => {
                return Err(CodecWireErrorConstructionError::BranchReasonMismatch);
            }
${categories.map((arm) => "    " + arm).join("\n")}
        };
        if expected != branch {
            return Err(CodecWireErrorConstructionError::BranchReasonMismatch);
        }
        Ok(Self::known_good(branch, reason))
    }

    /// A malformed input envelope.
    #[must_use]
    pub const fn malformed_protobuf() -> Self {
        Self::known_good(CodecWireErrorBranch::Boundary, CodecErrorReason::CODEC_ERROR_REASON_BOUNDARY_MALFORMED_PROTOBUF)
    }

    /// A provider failure with no input detail.
    #[must_use]
    pub const fn internal() -> Self {
        Self::known_good(CodecWireErrorBranch::Backend, CodecErrorReason::CODEC_ERROR_REASON_BACKEND_INTERNAL)
    }
${detailed.map(({ name, type }) => `
    /// Preserve the ${type} detail and assign an explicit origin.
    #[must_use]
    pub fn from_${name}_reason(reason: ${type}Reason) -> Self {
        Self::classify_${name}_reason(reason)
    }`).join("\n")}
}

/// Construct the operation error directly from the validated classification.
#[must_use]
pub fn codec_api_error(error: CodecWireError) -> crate::generated::proto::reallyme::codec::v1::CodecApiError {
    use crate::generated::proto::reallyme::codec::v1 as proto;
    use proto::codec_api_error::Error as Branch;
    let reason = error.reason.into();
    let branch = match error.detail {
${detailed.map(({ variant, type }) => `        ErrorDetail::${variant}(detail) => Branch::${variant}(Box::new(proto::${type} {
            reason,
            detail: detail.into(),
        })),`).join("\n")}
        ErrorDetail::None => match error.branch {
${base.map(({ variant, type }) => `            CodecWireErrorBranch::${variant} => Branch::${variant}(Box::new(proto::${type} { reason })),`).join("\n")}
        },
    };
    proto::CodecApiError {
        error: Some(branch),
        origin: match error.origin {
${origins.map(({ name, identifier }) => `            CodecWireErrorOrigin::${name} => proto::CodecErrorOrigin::${identifier}.into(),`).join("\n")}
        },
    }
}
`;
}
