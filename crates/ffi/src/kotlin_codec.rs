// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

#![allow(unsafe_code)]

//! JNI bridge for the Kotlin ReallyMe codec package.
//!
//! The Kotlin codec facade deliberately delegates to the Rust codec crates
//! through the same C ABI Swift uses. Kotlin owns only type validation and
//! JVM packaging; base encodings, multicodec, DAG-CBOR, JCS, and PEM parsing
//! remain single-sourced in Rust.

use crate::codec::{
    rm_codec_abi_version, rm_codec_max_ffi_input_bytes, rm_codec_max_ffi_output_bytes,
    rm_codec_max_operation_response_bytes, rm_codec_package_version_major,
    rm_codec_package_version_minor, rm_codec_package_version_patch, rm_codec_process_operation,
    rm_codec_process_operation_json,
};
use crate::guard::with_redacted_panic_hook;
use crate::jni_capacity::{probed_output_capacity, validate_output_copy};
use crate::status::CODEC_OK;
use codec_proto::{MAX_CODEC_PROTO_JSON_BYTES, MAX_CODEC_PROTO_MESSAGE_BYTES};
use codec_runtime::operation_contract::resource_limit_operation_response;
use jni::objects::{JByteArray, JObject};
use jni::sys::{jbyteArray, jint, jlong};
use jni::{EnvUnowned, Outcome};
use std::ptr;

const INITIAL_OPERATION_OUTPUT_CAPACITY: usize = 4_096;

#[path = "kotlin_codec/map_error.rs"]
mod map_error;
use map_error::{throw_provider_failure, throw_provider_failure_if_clear};

fn guarded_jni_call<F, T>(operation: F) -> Option<T>
where
    F: FnOnce() -> T,
{
    // Hook installation happens before the JNI crate's own panic conversion.
    // Keep it inside an unwind guard so an installation failure cannot cross
    // the exported JNI boundary.
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        with_redacted_panic_hook(operation)
    }))
    .ok()
}
use zeroize::Zeroizing;

type ProcessEnvelope = unsafe extern "C" fn(*const u8, usize, *mut u8, usize, *mut usize) -> i32;

include!("generated/jni.rs");

fn process_operation_output<'local>(
    mut env: EnvUnowned<'local>,
    request: JByteArray<'local>,
    max_request_len: usize,
    process: ProcessEnvelope,
) -> jbyteArray {
    let Some(outcome) = guarded_jni_call(|| {
        env.with_env(|env| -> jni::errors::Result<jbyteArray> {
            if request.len(env)? > max_request_len {
                let response = resource_limit_operation_response();
                return env
                    .byte_array_from_slice(response.as_slice())
                    .map(|value| value.into_raw());
            }
            let request = snapshot_proto_request_bytes(env, request)?;
            let output = call_operation_boundary(env, request.as_slice(), process)?;
            env.byte_array_from_slice(output.as_slice())
                .map(|value| value.into_raw())
        })
    }) else {
        throw_provider_failure_if_clear(&mut env);
        return ptr::null_mut();
    };
    match outcome.into_outcome() {
        Outcome::Ok(value) => value,
        Outcome::Err(_) | Outcome::Panic(_) => {
            throw_provider_failure_if_clear(&mut env);
            ptr::null_mut()
        }
    }
}

fn initial_operation_output_capacity(request_len: usize) -> usize {
    request_len.saturating_mul(2).clamp(
        INITIAL_OPERATION_OUTPUT_CAPACITY,
        MAX_CODEC_PROTO_MESSAGE_BYTES,
    )
}

fn try_allocate_zeroizing(capacity: usize) -> Option<Zeroizing<Vec<u8>>> {
    let mut output = Zeroizing::new(Vec::new());
    output.try_reserve_exact(capacity).ok()?;
    output.resize(capacity, 0);
    Some(output)
}

fn call_operation_boundary<'local>(
    env: &mut jni::Env<'local>,
    request_bytes: &[u8],
    process: ProcessEnvelope,
) -> jni::errors::Result<Zeroizing<Vec<u8>>> {
    let initial_capacity = initial_operation_output_capacity(request_bytes.len());
    let Some(mut initial_output) = try_allocate_zeroizing(initial_capacity) else {
        return throw_provider_failure(env);
    };
    let mut produced_len = 0_usize;
    // SAFETY: The request and initial output vectors are distinct
    // JNI-frame-owned allocations and `produced_len` is writable stack storage.
    let probe_status = unsafe {
        process(
            request_bytes.as_ptr(),
            request_bytes.len(),
            initial_output.as_mut_ptr(),
            initial_output.len(),
            &mut produced_len,
        )
    };
    if probe_status == CODEC_OK {
        if !(1..=initial_output.len()).contains(&produced_len) {
            return throw_provider_failure(env);
        }
        initial_output.truncate(produced_len);
        return Ok(initial_output);
    }
    drop(initial_output);

    let Some(capacity) = probed_output_capacity(probe_status, produced_len) else {
        return throw_provider_failure(env);
    };
    let Some(mut output) = try_allocate_zeroizing(capacity) else {
        return throw_provider_failure(env);
    };
    // The second call must report its own length. The probe's length is
    // already captured as capacity and cannot serve as a copy receipt.
    let mut copied_len = 0_usize;
    // SAFETY: The request and output vectors are distinct JNI-frame-owned
    // allocations and `copied_len` is writable stack storage.
    let status = unsafe {
        process(
            request_bytes.as_ptr(),
            request_bytes.len(),
            output.as_mut_ptr(),
            output.len(),
            &mut copied_len,
        )
    };
    if validate_output_copy(status, copied_len, output.len()).is_err() {
        return throw_provider_failure(env);
    }
    Ok(output)
}

fn snapshot_proto_request_bytes<'local>(
    env: &mut jni::Env<'local>,
    request: JByteArray<'local>,
) -> jni::errors::Result<Zeroizing<Vec<u8>>> {
    // The caller checks the Java array length against the wire cap before
    // copying. Keep that check at the only allocation site for this request.
    match env.convert_byte_array(&request) {
        Ok(value) => Ok(Zeroizing::new(value)),
        Err(_) => throw_provider_failure(env),
    }
}

#[cfg(test)]
#[path = "kotlin_codec_tests.rs"]
mod tests;
