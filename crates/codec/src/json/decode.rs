// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use core::fmt;
use core::hash::{BuildHasher, Hasher};
use core::num::NonZeroUsize;
use std::collections::hash_map::RandomState;

use buffa::MessageField;
use codec_proto::generated::proto::reallyme::codec::v1 as proto;
use proto::codec_json_value::Kind;
use serde::de::{MapAccess, SeqAccess, Visitor};
use serde::Deserializer;
use serde_json::value::RawValue;
use zeroize::Zeroizing;

use super::{
    error::{invalid_json, overflow},
    limits::Budget,
    string, DecodeResult, ErrorReason as R, JsonError, Limits, Value,
};

const LINEAR_DUPLICATE_SCAN_LIMIT: usize = 16;
const INITIAL_KEY_INDEX_SLOTS: usize = 64;

fn alloc_failure() -> JsonError {
    JsonError::new(R::CODEC_ERROR_REASON_CANONICAL_JSON_ALLOCATION_FAILURE)
}

enum KeyProbe {
    Linear { next: usize },
    Hashed { slot: usize },
}

/// Index of already-accepted object member positions, storing only indices into
/// `CodecJsonObject::members` so secret keys are never copied outside their
/// wiping owners.
struct KeyIndex {
    hasher: Option<RandomState>,
    slots: Vec<Option<NonZeroUsize>>,
}

impl KeyIndex {
    fn new() -> Self {
        Self {
            hasher: None,
            slots: Vec::new(),
        }
    }

    fn hash_key(state: &RandomState, key: &str, budget: &mut Budget) -> Result<usize, JsonError> {
        let work = key.len().checked_add(1).ok_or_else(overflow)?;
        budget.scan(work)?;
        let mut hasher = state.build_hasher();
        hasher.write(key.as_bytes());
        let digest = Zeroizing::new(hasher.finish());
        usize::try_from(*digest)
            .or_else(|_| usize::try_from(*digest & u64::from(u32::MAX)))
            .map_err(|_| overflow())
    }

    fn grow(
        &mut self,
        members: &[proto::CodecJsonMember],
        target_slots: usize,
        budget: &mut Budget,
    ) -> Result<(), JsonError> {
        let state = self.hasher.get_or_insert_with(RandomState::new);
        let mut next_slots = Vec::new();
        next_slots
            .try_reserve_exact(target_slots)
            .map_err(|_| alloc_failure())?;
        next_slots.resize(target_slots, None);
        let mask = target_slots.checked_sub(1).ok_or_else(overflow)?;
        for (index, member) in members.iter().enumerate() {
            let mut slot = Self::hash_key(state, member.name.as_str(), budget)? & mask;
            while next_slots.get(slot).and_then(|entry| *entry).is_some() {
                slot = slot.wrapping_add(1) & mask;
            }
            let encoded = index
                .checked_add(1)
                .and_then(NonZeroUsize::new)
                .ok_or_else(overflow)?;
            let target = next_slots.get_mut(slot).ok_or_else(overflow)?;
            *target = Some(encoded);
        }
        self.slots = next_slots;
        Ok(())
    }

    fn probe(
        &mut self,
        members: &[proto::CodecJsonMember],
        name: &str,
        budget: &mut Budget,
    ) -> Result<KeyProbe, JsonError> {
        if self.slots.is_empty() && members.len() < LINEAR_DUPLICATE_SCAN_LIMIT {
            return Ok(KeyProbe::Linear { next: 0 });
        }
        if self.slots.is_empty() {
            self.grow(members, INITIAL_KEY_INDEX_SLOTS, budget)?;
        } else {
            let next_count = members.len().checked_add(1).ok_or_else(overflow)?;
            let required = next_count.checked_mul(2).ok_or_else(overflow)?;
            if required > self.slots.len() {
                let target = self.slots.len().checked_mul(2).ok_or_else(overflow)?;
                self.grow(members, target, budget)?;
            }
        }
        let state = self.hasher.as_ref().ok_or_else(overflow)?;
        let mask = self.slots.len().checked_sub(1).ok_or_else(overflow)?;
        let slot = Self::hash_key(state, name, budget)? & mask;
        Ok(KeyProbe::Hashed { slot })
    }

    fn next_member(&self, probe: &mut KeyProbe, member_count: usize) -> Option<usize> {
        match probe {
            KeyProbe::Linear { next } => {
                if *next >= member_count {
                    return None;
                }
                let current = *next;
                *next = current.saturating_add(1);
                Some(current)
            }
            KeyProbe::Hashed { slot } => {
                let entry = *self.slots.get(*slot)?;
                let existing = entry?.get().checked_sub(1)?;
                let mask = self.slots.len().checked_sub(1)?;
                *slot = slot.wrapping_add(1) & mask;
                Some(existing)
            }
        }
    }

    fn record_inserted(&mut self, probe: KeyProbe, member_index: usize) -> Result<(), JsonError> {
        if let KeyProbe::Hashed { slot } = probe {
            let encoded = member_index
                .checked_add(1)
                .and_then(NonZeroUsize::new)
                .ok_or_else(overflow)?;
            let target = self.slots.get_mut(slot).ok_or_else(overflow)?;
            *target = Some(encoded);
        }
        Ok(())
    }
}

/// Decode exactly one bounded JSON document into its generated wiping owner.
/// Duplicate decoded keys are rejected independently at every object level.
pub fn decode(input: &[u8], limits: Option<&Limits>) -> Result<DecodeResult, JsonError> {
    let mut budget = Budget::new(limits)?;
    if input.len() > budget.input {
        return Err(JsonError::new(
            R::CODEC_ERROR_REASON_CANONICAL_JSON_INPUT_LIMIT,
        ));
    }
    budget.scan(input.len())?;
    // RawValue's borrowed reader scans strings without decoding them. Its
    // internal scratch contains framing delimiters, never string payloads.
    let raw: &RawValue = serde_json::from_slice(input).map_err(|_| invalid_json())?;
    let value = parse(raw, &mut budget, 0)?;
    Ok(DecodeResult {
        value: MessageField::some(value),
    })
}

fn parse(raw: &RawValue, budget: &mut Budget, depth: usize) -> Result<Value, JsonError> {
    let text = raw.get();
    budget.scan(text.len())?;
    budget.node()?;
    let kind = match text.as_bytes().first() {
        Some(b'"') => Kind::StringValue(string::decode(text, budget)?),
        Some(b'n') if text == "null" => Kind::NullValue(Box::default()),
        Some(b't') if text == "true" => Kind::BoolValue(true),
        Some(b'f') if text == "false" => Kind::BoolValue(false),
        Some(b'[' | b'{') => {
            let next = depth.checked_add(1).ok_or_else(overflow)?;
            if next > budget.depth {
                return Err(JsonError::new(
                    R::CODEC_ERROR_REASON_CANONICAL_JSON_DEPTH_LIMIT,
                ));
            }
            let mut parser = serde_json::Deserializer::from_str(text);
            // Depth is enforced before each child projection. RawValue scans
            // nested syntax iteratively, so it does not recurse on the stack.
            let result = if text.starts_with('[') {
                parser.deserialize_seq(ArrayVisitor {
                    budget,
                    depth: next,
                })
            } else {
                parser.deserialize_map(ObjectVisitor {
                    budget,
                    depth: next,
                })
            };
            let result = result.map_err(|_| budget.failure.take().unwrap_or_else(invalid_json))?;
            parser.end().map_err(|_| invalid_json())?;
            result
        }
        Some(b'-' | b'0'..=b'9') => {
            // Parsing directly into a primitive keeps number admission
            // independent of Serde's arbitrary_precision feature unification.
            let value = Zeroizing::new(text.parse::<f64>().map_err(|_| invalid_json())?);
            if !value.is_finite() {
                return Err(JsonError::new(
                    R::CODEC_ERROR_REASON_CANONICAL_JSON_NUMBER_OUT_OF_RANGE,
                ));
            }
            Kind::NumberText(string::number_text(text, budget)?)
        }
        _ => return Err(invalid_json()),
    };
    Ok(Value { kind: Some(kind) })
}

struct ArrayVisitor<'a> {
    budget: &'a mut Budget,
    depth: usize,
}

impl<'de> Visitor<'de> for ArrayVisitor<'_> {
    type Value = Kind;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a bounded JSON array")
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut input: A) -> Result<Kind, A::Error> {
        let mut array = proto::CodecJsonArray::default();
        while let Some(raw) = input.next_element::<&RawValue>()? {
            if array.values.len() >= self.budget.entries {
                return Err(self.budget.reject(JsonError::new(
                    R::CODEC_ERROR_REASON_CANONICAL_JSON_ENTRY_LIMIT,
                )));
            }
            let value =
                parse(raw, self.budget, self.depth).map_err(|error| self.budget.reject(error))?;
            array.values.push(value);
        }
        Ok(Kind::ArrayValue(Box::new(array)))
    }
}

struct ObjectVisitor<'a> {
    budget: &'a mut Budget,
    depth: usize,
}

impl<'de> Visitor<'de> for ObjectVisitor<'_> {
    type Value = Kind;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("a bounded unambiguous JSON object")
    }

    fn visit_map<A: MapAccess<'de>>(self, mut input: A) -> Result<Kind, A::Error> {
        let mut object = proto::CodecJsonObject::default();
        let mut key_index = KeyIndex::new();
        // RawValue works for object keys too. Asking Serde for String here
        // would reintroduce escaped-key scratch outside the wiping owner.
        while let Some(raw) = input.next_key::<&RawValue>()? {
            if object.members.len() >= self.budget.entries {
                return Err(self.budget.reject(JsonError::new(
                    R::CODEC_ERROR_REASON_CANONICAL_JSON_ENTRY_LIMIT,
                )));
            }
            self.budget
                .scan(raw.get().len())
                .map_err(|error| self.budget.reject(error))?;
            let name = string::decode(raw.get(), self.budget)
                .map_err(|error| self.budget.reject(error))?;
            let mut probe = key_index
                .probe(&object.members, name.as_str(), self.budget)
                .map_err(|error| self.budget.reject(error))?;
            while let Some(existing) = key_index.next_member(&mut probe, object.members.len()) {
                let member = object
                    .members
                    .get(existing)
                    .ok_or_else(|| self.budget.reject(overflow()))?;
                // Bound duplicate detection too: adversarial common-prefix
                // names must not turn a small document into unmetered work.
                let compared = member
                    .name
                    .len()
                    .min(name.len())
                    .checked_add(1)
                    .ok_or_else(overflow)
                    .map_err(|error| self.budget.reject(error))?;
                self.budget
                    .scan(compared)
                    .map_err(|error| self.budget.reject(error))?;
                if member.name == name {
                    return Err(self.budget.reject(JsonError::new(
                        R::CODEC_ERROR_REASON_CANONICAL_JSON_DUPLICATE_PROPERTY,
                    )));
                }
            }
            let raw = input.next_value::<&RawValue>()?;
            let value =
                parse(raw, self.budget, self.depth).map_err(|error| self.budget.reject(error))?;
            let member_index = object.members.len();
            object.members.push(proto::CodecJsonMember {
                name,
                value: MessageField::some(value),
            });
            key_index
                .record_inserted(probe, member_index)
                .map_err(|error| self.budget.reject(error))?;
        }
        Ok(Kind::ObjectValue(Box::new(object)))
    }
}
