// SPDX-FileCopyrightText: 2026 ReallyMe Technologies Limited
//
// SPDX-License-Identifier: MIT OR Apache-2.0

package me.really.codec

public object ReallyMeDeterministicCbor {
    @JvmStatic
    public fun nullValue(): ReallyMeDeterministicCborValue = ReallyMeDeterministicCborValue.Null

    @JvmStatic
    public fun bool(value: Boolean): ReallyMeDeterministicCborValue = ReallyMeDeterministicCborValue.Bool(value)

    @JvmStatic
    public fun unsigned(value: ULong): ReallyMeDeterministicCborValue =
        ReallyMeDeterministicCborValue.Integer(
            ReallyMeDeterministicCborInteger.Unsigned(value),
        )

    @JvmStatic
    public fun unsignedLong(value: Long): ReallyMeDeterministicCborValue {
        if (value < 0) {
            throw ReallyMeCodecException.InvalidInput()
        }
        return unsigned(value.toULong())
    }

    /** Constructs the full u64 range from Java without signed-long truncation. */
    @JvmStatic
    public fun unsignedDecimal(value: String): ReallyMeDeterministicCborValue {
        if (value.isEmpty() || value.length > 20 || value.any { it !in '0'..'9' }) {
            throw ReallyMeCodecException.InvalidInput()
        }
        val parsed = value.toULongOrNull() ?: throw ReallyMeCodecException.InvalidInput()
        if (parsed.toString() != value) {
            throw ReallyMeCodecException.InvalidInput()
        }
        return unsigned(parsed)
    }

    @JvmStatic
    public fun negative(value: Long): ReallyMeDeterministicCborValue =
        ReallyMeDeterministicCborValue.Integer(
            ReallyMeDeterministicCborInteger.Negative.of(value),
        )

    @JvmStatic
    public fun text(value: String): ReallyMeDeterministicCborValue = ReallyMeDeterministicCborValue.Text(value)

    @JvmStatic
    public fun bytes(value: ByteArray): ReallyMeDeterministicCborValue = ReallyMeDeterministicCborValue.Bytes(value)

    @JvmStatic
    public fun array(values: List<ReallyMeDeterministicCborValue>): ReallyMeDeterministicCborValue =
        ReallyMeDeterministicCborValue.Array(values)

    @JvmStatic
    public fun mapInt(entries: List<Pair<ULong, ReallyMeDeterministicCborValue>>): ReallyMeDeterministicCborValue =
        ReallyMeDeterministicCborValue.Map(
            entries.map { entry ->
                ReallyMeDeterministicCborMapEntry(
                    key =
                        ReallyMeDeterministicCborMapKey.Integer(
                            ReallyMeDeterministicCborInteger.Unsigned(entry.first),
                        ),
                    value = entry.second,
                )
            },
        )

    @JvmStatic
    public fun mapUnsignedLong(entries: Map<Long, ReallyMeDeterministicCborValue>): ReallyMeDeterministicCborValue =
        ReallyMeDeterministicCborValue.Map(
            entries.entries.map { entry ->
                val key = entry.key
                if (key < 0) {
                    throw ReallyMeCodecException.InvalidInput()
                }
                ReallyMeDeterministicCborMapEntry(
                    key =
                        ReallyMeDeterministicCborMapKey.Integer(
                            ReallyMeDeterministicCborInteger.Unsigned(key.toULong()),
                        ),
                    value = entry.value,
                )
            },
        )

    @JvmStatic
    public fun mapText(entries: List<Pair<String, ReallyMeDeterministicCborValue>>): ReallyMeDeterministicCborValue =
        ReallyMeDeterministicCborValue.Map(
            entries.map { entry ->
                ReallyMeDeterministicCborMapEntry(
                    key = ReallyMeDeterministicCborMapKey.Text(entry.first),
                    value = entry.second,
                )
            },
        )

    @JvmStatic
    public fun mapText(entries: Map<String, ReallyMeDeterministicCborValue>): ReallyMeDeterministicCborValue =
        ReallyMeDeterministicCborValue.Map(
            entries.entries.map { entry ->
                ReallyMeDeterministicCborMapEntry(
                    key = ReallyMeDeterministicCborMapKey.Text(entry.key),
                    value = entry.value,
                )
            },
        )

    @JvmStatic
    public fun intKey(value: ULong): ReallyMeDeterministicCborMapKey =
        ReallyMeDeterministicCborMapKey.Integer(
            ReallyMeDeterministicCborInteger.Unsigned(value),
        )

    @JvmStatic
    public fun intKey(value: Long): ReallyMeDeterministicCborMapKey =
        if (value >= 0) {
            ReallyMeDeterministicCborMapKey.Integer(
                ReallyMeDeterministicCborInteger.Unsigned(value.toULong()),
            )
        } else {
            ReallyMeDeterministicCborMapKey.Integer(
                ReallyMeDeterministicCborInteger.Negative.of(value),
            )
        }

    @JvmStatic
    public fun textKey(value: String): ReallyMeDeterministicCborMapKey = ReallyMeDeterministicCborMapKey.Text(value)

    @JvmStatic
    public fun entry(
        key: ReallyMeDeterministicCborMapKey,
        value: ReallyMeDeterministicCborValue,
    ): ReallyMeDeterministicCborMapEntry = ReallyMeDeterministicCborMapEntry(key, value)
}

public object ReallyMeDagCbor {
    @JvmStatic
    public fun nullValue(): ReallyMeDeterministicCborValue = ReallyMeDeterministicCbor.nullValue()

    @JvmStatic
    public fun bool(value: Boolean): ReallyMeDeterministicCborValue = ReallyMeDeterministicCbor.bool(value)

    @JvmStatic
    public fun unsigned(value: ULong): ReallyMeDeterministicCborValue = ReallyMeDeterministicCbor.unsigned(value)

    @JvmStatic
    public fun unsignedLong(value: Long): ReallyMeDeterministicCborValue = ReallyMeDeterministicCbor.unsignedLong(value)

    @JvmStatic
    public fun negative(value: Long): ReallyMeDeterministicCborValue = ReallyMeDeterministicCbor.negative(value)

    @JvmStatic
    public fun text(value: String): ReallyMeDeterministicCborValue = ReallyMeDeterministicCbor.text(value)

    @JvmStatic
    public fun bytes(value: ByteArray): ReallyMeDeterministicCborValue = ReallyMeDeterministicCbor.bytes(value)

    @JvmStatic
    public fun array(values: List<ReallyMeDeterministicCborValue>): ReallyMeDeterministicCborValue =
        ReallyMeDeterministicCbor.array(values)

    @JvmStatic
    public fun mapText(entries: List<Pair<String, ReallyMeDeterministicCborValue>>): ReallyMeDeterministicCborValue =
        ReallyMeDeterministicCbor.mapText(entries)

    @JvmStatic
    public fun mapText(entries: Map<String, ReallyMeDeterministicCborValue>): ReallyMeDeterministicCborValue =
        ReallyMeDeterministicCbor.mapText(entries)
}
