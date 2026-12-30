type Source = ArrayBuffer | ArrayBufferView | Response | URL | string;

/** The names to attach the fonts of `font="round"` and `font="plain"` with. */
export type AlchemeshLetters = "letters:round" | "letters:plain";

/** The bytes to attach with `session.insertAsset(name, bytes)`. Without `file` it is the font of this package. */
export function loadLetters(name: AlchemeshLetters, file?: Source): Promise<Uint8Array<ArrayBuffer>>;

/** The name of the file that an error of the engine asks for, when it has letters. */
export function lettersIn(error: unknown): AlchemeshLetters | null;
