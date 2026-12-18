// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use zeroize::{ZeroizeOnDrop, Zeroizing};

use crate::PemLabel;

include!("generated/document.rs");

// The DER owner already wipes its full capacity on drop. Exposing the marker
// lets generic secret-owner code enforce that lifetime guarantee at compile
// time without making the document Clone or Debug.
impl ZeroizeOnDrop for PemDocument {}
