// Flatten an intersection into one object type, so a hover shows its keys.
// Intersect with `{}`, because a hover otherwise shows `Simplify<...>` around the intersection.
// Keep this one rather than type-fest's, because its check for branded primitives drops the keys' types from `unmet` and `differing`.
// oxlint-disable-next-line typescript/ban-types - the `{}` is what makes a hover show the flattened type
export type Simplify<T> = { [K in keyof T]: T[K] } & {}

/** `K` when it's an index signature's key type, like `string`, or nothing for a literal key. */
export type IndexSignatureKey<K> = string extends K ? K : never

/** `K` when it's a literal string key, like `"image"`, or nothing for an index signature's key type or a symbol. */
export type LiteralKey<K> = K extends string ? (string extends K ? never : K) : never
