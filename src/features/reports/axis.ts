/**
 * Which x-axis positions get a written label.
 *
 * Thinning by `index % every === 0` alone drops the final bucket, so the
 * axis stops short of the period's end; adding the final bucket back
 * unconditionally collides it with the previous label whenever the count
 * does not divide evenly ("25 Sep30 Sep"). This keeps the last label — the
 * one that says where the period ends — and drops the neighbour it would
 * have overlapped instead.
 */
export function axisLabelIndices(count: number, every: number): Set<number> {
  if (count === 0) return new Set();
  const last = count - 1;
  const indices = new Set<number>();
  for (let i = 0; i < count; i += Math.max(1, every)) indices.add(i);

  if (!indices.has(last)) {
    // The label before the end is removed only if the end would sit on top
    // of it — half a slot is the closest two labels may come.
    const previous = [...indices].pop();
    if (previous !== undefined && last - previous < Math.max(1, every) / 2 && previous !== 0) {
      indices.delete(previous);
    }
    indices.add(last);
  }

  return indices;
}
