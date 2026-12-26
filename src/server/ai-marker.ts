import "server-only";
/**
 * The AI-origin marker for pictures this app re-encodes (PIN-301).
 *
 * Muse Image marks its files as AI-made (XMP and C2PA), and sharp
 * drops all metadata when it re-encodes. A resized copy cannot keep
 * a valid C2PA signature, so it carries this XMP packet only: the
 * IPTC "made by a trained model" source type and nothing else.
 *
 * `scripts/showcase/web.mjs` holds the same packet for the landing
 * pictures (app code never imports from scripts/);
 * `scripts/showcase/web.test.mjs` checks that the two match.
 */
export const IPTC_AI_SOURCE = "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia";

export const AI_XMP_PACKET = [
  '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>',
  '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
  '<rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/">',
  `<Iptc4xmpExt:DigitalSourceType>${IPTC_AI_SOURCE}</Iptc4xmpExt:DigitalSourceType>`,
  "</rdf:Description>",
  "</rdf:RDF>",
  "</x:xmpmeta>",
  '<?xpacket end="r"?>',
].join("");

/** Whether an encoded picture carries the packet. WebP stores XMP uncompressed, so no decode is needed. */
export function hasAiMarker(bytes: Buffer): boolean {
  return bytes.includes(AI_XMP_PACKET);
}
