declare const brand: unique symbol;

/**
 * A nominal type: a `T` that passed validation or came from a trusted constructor. The brand
 * exists only for the compiler; at run time a branded value is the plain value.
 */
export type Brand<T, Name extends string> = T & { readonly [brand]: Name };
