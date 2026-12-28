/// <reference types="next/image-types/global" />
import mark from "./mark.webp";

/** The knot of Alchemesh. The name always stands beside it. `npm run brand-pictures` makes the file. */
export const Mark = ({ size }: { size: number }) => <img src={mark.src} alt="" width={size} height={size} />;
