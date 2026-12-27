import { LAMP, TABLE } from "../../../../src/about/table.ts";
import { build } from "../../../../src/about/scripts.ts";

/** The engine makes these files from their scripts when the page is built, so they are never behind. */
export const dynamic = "force-static";
export const dynamicParams = false;
export const generateStaticParams = () => [LAMP, ...TABLE].map(({ id }) => ({ file: `${id}.glb` }));

export async function GET(_: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  return new Response(await build(file.replace(/\.glb$/, "")), { headers: { "content-type": "model/gltf-binary" } });
}
