// Loads gzip-compressed binary assets shipped with the game.
export async function loadBinary(name) {
  const res = await fetch(new URL(`../../assets/data/${name}`, import.meta.url));
  if (!res.ok) throw new Error(`Could not load ${name}: ${res.status}`);
  const buf = await res.arrayBuffer();
  const u8 = new Uint8Array(buf);
  // Some hosts decompress .bin transparently; only inflate when the gzip header is present.
  if (u8[0] !== 0x1f || u8[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
