/** Copies a picture, in the only type that every browser takes. */
export async function copyPicture(url: string): Promise<boolean> {
  const png = async () => {
    // The security policy of the page lets an image read this address, and no request.
    const image = Object.assign(new Image(), { src: url });
    await image.decode();
    const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return canvas.convertToBlob({ type: "image/png" });
  };
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]);
    return true;
  } catch {
    return false;
  }
}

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
