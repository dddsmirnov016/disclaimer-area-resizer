/**
 * Common display ad sizes (IAB and Yandex Advertising Network formats). Used
 * only as a hint that a frame is a whole banner, never to compute areas.
 */
const STANDARD_AD_SIZES: ReadonlyArray<readonly [number, number]> = [
  [120, 600], [160, 600], [180, 150], [200, 200], [240, 400], [240, 600],
  [250, 250], [300, 50], [300, 250], [300, 300], [300, 500], [300, 600],
  [320, 50], [320, 100], [320, 250], [320, 480], [336, 280], [468, 60],
  [480, 320], [640, 100], [640, 200], [660, 82], [728, 90], [970, 90],
  [970, 250], [1000, 120], [1080, 1080], [1080, 1350], [1080, 1920], [1200, 628],
  [1920, 1080],
];

/** Size written in a layer name, e.g. «300x250», «728 × 90», «240х400». */
const SIZE_IN_NAME_RE = /\d{2,4}\s*[x×хX]\s*\d{2,4}/;

export function isStandardAdSize(width: number, height: number): boolean {
  return STANDARD_AD_SIZES.some(
    ([w, h]) => Math.abs(width - w) <= 1 && Math.abs(height - h) <= 1
  );
}

export function hasSizeInName(name: string): boolean {
  return SIZE_IN_NAME_RE.test(name);
}
