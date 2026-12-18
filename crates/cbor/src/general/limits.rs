// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::error::{error, CborError, ErrorReason};
use super::profile::Profile;

include!("../generated/general_limits.rs");

const ENCODED_KEY_MAX_SCAN_NODES: usize = 1_048_576;
const ENCODED_KEY_MAX_COMPARISON_BYTES: usize = 1_048_576;

pub(super) struct Budget {
    pub(super) limits: Limits,
    pub(super) work: usize,
    nodes: usize,
    bytes: usize,
    text: usize,
    encoded_keys: Option<EncodedKeyWork>,
}

struct EncodedKeyWork {
    scan_nodes_left: usize,
    comparison_bytes_left: usize,
}

impl Budget {
    pub(super) const fn new(limits: Limits) -> Self {
        Self {
            limits,
            work: 0,
            nodes: 0,
            bytes: 0,
            text: 0,
            encoded_keys: None,
        }
    }

    pub(super) fn for_profile(limits: Limits, profile: Profile) -> Self {
        let mut budget = Self::new(limits);
        if profile.has_encoded_scalar_keys() {
            budget.encoded_keys = Some(EncodedKeyWork {
                scan_nodes_left: ENCODED_KEY_MAX_SCAN_NODES,
                comparison_bytes_left: ENCODED_KEY_MAX_COMPARISON_BYTES,
            });
        }
        budget
    }

    pub(super) const fn has_encoded_scalar_keys(&self) -> bool {
        self.encoded_keys.is_some()
    }

    pub(super) fn encoded_key_scan_node(
        &mut self,
        depth: usize,
        account: bool,
    ) -> Result<(), CborError> {
        if let Some(encoded_keys) = &mut self.encoded_keys {
            if !account {
                encoded_keys.scan_nodes_left = encoded_keys
                    .scan_nodes_left
                    .checked_sub(1)
                    .ok_or(error(ErrorReason::WorkLimit))?;
            }
        }
        self.check_item_depth(depth)
    }

    pub(super) fn check_item_depth(&self, depth: usize) -> Result<(), CborError> {
        // The encoded-key preflight limits visited nodes. An empty container
        // at the last allowed depth has no deeper node to visit.
        if self.has_encoded_scalar_keys() && depth > self.limits.depth {
            return Err(error(ErrorReason::DepthLimit));
        }
        Ok(())
    }

    pub(super) fn encoded_key_compare_bytes(
        &mut self,
        left: usize,
        right: usize,
    ) -> Result<(), CborError> {
        let cost = left
            .checked_add(right)
            .ok_or(error(ErrorReason::ArithmeticOverflow))?;
        self.charge(cost)?;
        let encoded_keys = self
            .encoded_keys
            .as_mut()
            .ok_or(error(ErrorReason::UnsupportedPolicy))?;
        encoded_keys.comparison_bytes_left = encoded_keys
            .comparison_bytes_left
            .checked_sub(cost)
            .ok_or(error(ErrorReason::WorkLimit))?;
        Ok(())
    }

    pub(super) fn charge(&mut self, amount: usize) -> Result<(), CborError> {
        self.work = self
            .work
            .checked_add(amount)
            .ok_or(error(ErrorReason::ArithmeticOverflow))?;
        if self.work > self.limits.work {
            return Err(error(ErrorReason::WorkLimit));
        }
        Ok(())
    }

    pub(super) fn node(&mut self) -> Result<(), CborError> {
        self.nodes = self
            .nodes
            .checked_add(1)
            .ok_or(error(ErrorReason::ArithmeticOverflow))?;
        if self.nodes > self.limits.nodes {
            return Err(error(ErrorReason::NodeLimit));
        }
        Ok(())
    }

    pub(super) fn declared_nodes(&self, count: usize) -> Result<(), CborError> {
        let total = self
            .nodes
            .checked_add(count)
            .ok_or(error(ErrorReason::ArithmeticOverflow))?;
        if total > self.limits.nodes {
            return Err(error(ErrorReason::NodeLimit));
        }
        let work = self
            .work
            .checked_add(count)
            .ok_or(error(ErrorReason::ArithmeticOverflow))?;
        if work > self.limits.work {
            return Err(error(ErrorReason::WorkLimit));
        }
        Ok(())
    }

    pub(super) fn contents(&mut self, amount: usize, text: bool) -> Result<(), CborError> {
        let (count, limit, reason) = if text {
            (&mut self.text, self.limits.text, ErrorReason::TextLimit)
        } else {
            (
                &mut self.bytes,
                self.limits.bytes,
                ErrorReason::ByteStringLimit,
            )
        };
        *count = count
            .checked_add(amount)
            .ok_or(error(ErrorReason::ArithmeticOverflow))?;
        if *count > limit {
            return Err(error(reason));
        }
        Ok(())
    }

    pub(super) fn enter(&self, depth: usize) -> Result<usize, CborError> {
        let next = depth
            .checked_add(1)
            .ok_or(error(ErrorReason::ArithmeticOverflow))?;
        if !self.has_encoded_scalar_keys() && next > self.limits.depth {
            return Err(error(ErrorReason::DepthLimit));
        }
        Ok(next)
    }
}

#[cfg(kani)]
#[path = "budget_proof_tests.rs"]
mod proofs;
