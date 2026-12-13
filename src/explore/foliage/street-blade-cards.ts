import { streetBladeAtlas as atlas } from "../materials/street-material-constants";

// A subset of the atlas cards crop through the middle of opaque blades and
// sometimes wrap their roots into the next row. Fit a complete tuft to each
// such quad at decode time. This is a viewer approximation, shared by the
// color, coverage and shadow passes. Never move a vertex or a plant pivot.
export function fitBladeCards(
  uv: number[],
  start: number,
  indices: readonly number[],
  first: number,
  base: number,
) {
  const count = (uv.length - start) / 2;
  const uses = new Uint16Array(count);
  for (let i = first; i < indices.length; i++) {
    const index = indices[i] - base;
    if (index < 0 || index >= count) return;
    uses[index]++;
  }
  const card = new Set<number>();
  for (let i = first; i + 5 < indices.length; i += 3) {
    card.clear();
    for (let j = i; j < i + 6; j++) card.add(indices[j] - base);
    if (card.size !== 4) continue;
    // A bent card has a second pair of triangles sharing its middle row.
    const references = () => Array.from(card).reduce((sum, id) => sum + uses[id], 0);
    const bent = references() !== 6;
    if (bent) {
      if (i + 11 >= indices.length) continue;
      for (let j = i + 6; j < i + 12; j++) card.add(indices[j] - base);
      if (references() !== 12) continue;
    }
    const rows = Array.from(card, (id) => start + id * 2).sort((l, r) => uv[l + 1] - uv[r + 1]);
    if (bent && rows.length !== 6) continue;
    const u = rows.map((id) => uv[id]);
    const width = Math.max(...u) - Math.min(...u);
    const roots = rows.length - 2;
    if (
      uv[rows[0] + 1] < atlas.lowerRow ||
      uv[rows[1] + 1] > atlas.tipEnd ||
      uv[rows[roots] + 1] < atlas.rootStart ||
      width < atlas.minimumWidth ||
      width > (bent ? atlas.bentWidth : atlas.maximumWidth)
    )
      continue;

    // Check that every triangle spans adjacent rows and the new mapping
    // preserves winding. Reject fans, folded strips and shared vertices.
    const target = new Map<number, number>();
    for (let r = 0; r < rows.length; r += 2) {
      const a = rows[r],
        b = rows[r + 1];
      target.set(a, r + Number(uv[a] > uv[b]));
      target.set(b, r + Number(uv[b] > uv[a]));
    }
    const end = i + (bent ? 12 : 6);
    let valid = true;
    for (let j = i; j < end; j += 3) {
      const a = start + (indices[j] - base) * 2,
        b = start + (indices[j + 1] - base) * 2,
        c = start + (indices[j + 2] - base) * 2;
      const area =
        (uv[b] - uv[a]) * (uv[c + 1] - uv[a + 1]) - (uv[c] - uv[a]) * (uv[b + 1] - uv[a + 1]);
      const x = target.get(a)!,
        y = target.get(b)!,
        z = target.get(c)!;
      const dx =
        ((y & 1) - (x & 1)) * ((z >> 1) - (x >> 1)) - ((z & 1) - (x & 1)) * ((y >> 1) - (x >> 1));
      if (Math.abs(dx) !== 1 || dx * area <= 0) {
        valid = false;
        break;
      }
    }
    if (!valid) continue;
    const column = Math.floor((u[roots] + u[roots + 1]) * 0.5 * atlas.columns);
    for (const [offset, slot] of target) {
      uv[offset] = (column + (slot & 1)) / atlas.columns;
      uv[offset + 1] = atlas.lowerRow + (1 - atlas.lowerRow) * ((slot >> 1) / (roots >> 1));
    }
    i = end - 3;
  }
}
