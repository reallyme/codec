// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::tlv;

fn unsigned(magnitude: &[u8]) -> Vec<u8> {
    let mut value = Vec::new();
    if magnitude.first().is_some_and(|byte| byte & 0x80 != 0) {
        value.push(0);
    }
    value.extend_from_slice(magnitude);
    tlv(0x02, &value)
}

pub(crate) fn pair(first: &[u8], second: &[u8]) -> Vec<u8> {
    let mut contents = unsigned(first);
    contents.extend_from_slice(&unsigned(second));
    tlv(0x30, &contents)
}
