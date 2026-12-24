/**
 * Copies a text that may take a moment to exist. Safari only lets a page copy right after a click,
 * so it gets the promise. Returns false when the browser does not let the page copy.
 */
export async function copy(text: Promise<string>): Promise<boolean> {
  const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
    return true;
  } catch {
    const value = await text;
    return navigator.clipboard.writeText(value).then(
      () => true,
      () => false,
    );
  }
}
