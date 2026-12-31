declare const role: unique symbol;

type Text<Role extends string> = string & { readonly [role]: Role };

/** Which thing it is, whatever its name or its content: a task, a built-in tool or a connection. */
export type ObjectId = Text<"object">;

/** Which saved version of a thing it is. It is opaque, and never a revision. */
export type VersionId = Text<"version">;

/** Which bytes they are: a SHA-256 in lowercase hexadecimal. */
export type Digest = Text<"digest">;
