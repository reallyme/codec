// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

use jni::EnvUnowned;

pub(super) fn throw_provider_failure_if_clear(env: &mut EnvUnowned<'_>) {
    let _outcome = env.with_env(|env| -> jni::errors::Result<()> {
        if !env.exception_check() {
            env.throw_new_void(jni::jni_str!(
                "me/really/codec/ReallyMeCodecException$ProviderFailure"
            ))?;
        }
        Ok(())
    });
}

pub(super) fn throw_provider_failure<'local, T>(
    env: &mut jni::Env<'local>,
) -> jni::errors::Result<T> {
    env.throw_new_void(jni::jni_str!(
        "me/really/codec/ReallyMeCodecException$ProviderFailure"
    ))?;
    Err(jni::errors::Error::JavaException)
}
