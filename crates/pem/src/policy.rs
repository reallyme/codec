// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::PemLabel;

include!("generated/defaults.rs");

include!("generated/policy.rs");

impl Default for PemDecodePolicy<'_> {
    fn default() -> Self {
        Self {
            allowed_labels: DEFAULT_ALLOWED_LABELS,
            max_input_len: DEFAULT_MAX_PEM_INPUT_LEN,
            max_der_len: DEFAULT_MAX_DER_LEN,
        }
    }
}

include!("generated/line_ending.rs");

impl PemLineEnding {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Lf => "\n",
            Self::Crlf => "\r\n",
        }
    }
}

impl Default for PemEncodeOptions {
    fn default() -> Self {
        Self {
            max_der_len: DEFAULT_MAX_DER_LEN,
            line_width: DEFAULT_PEM_LINE_WIDTH,
            line_ending: PemLineEnding::Lf,
        }
    }
}
