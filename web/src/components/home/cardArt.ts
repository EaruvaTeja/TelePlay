// W5.7: the card pictures are the design's six scenes (design/hearth-home-v2.html artSvg), generated
// from the design file. Index is (n - 1) % 6, where n is the card's data-art number (1 to 12).
export const DESIGN_SCENES: readonly string[] = [
  '<circle class="shine" cx="120" cy="22" r="13"/><path class="shape" d="M0 63Q34 41 75 60T160 51V90H0Z"/><path class="shape2" d="M0 74Q48 55 98 73T160 64V90H0Z"/>',
  '<circle class="shine" cx="29" cy="20" r="9"/><path class="shape" d="M0 70 38 30 68 60 102 24 160 72V90H0Z"/><path class="shape2" d="M0 80 50 51 90 76 128 52 160 80V90H0Z"/>',
  '<circle class="shine" cx="82" cy="28" r="15"/><path class="shape" d="M0 64Q44 48 90 63T160 56V90H0Z"/><path class="shape2" d="M0 74Q56 61 110 75T160 69V90H0Z"/>',
  '<circle class="shine" cx="130" cy="20" r="10"/><path class="shape" d="M16 90V54L35 39 54 54V90Z"/><path class="shape2" d="M68 90V45H108V90Z"/><path class="shape" d="M120 90V61H148V90Z"/>',
  '<rect class="shape" y="54" width="160" height="36"/><circle class="shine" cx="102" cy="35" r="11"/><path class="shape2" d="M0 69Q36 63 67 71T160 67V90H0Z"/>',
  '<path class="shape" d="M0 90 33 49 60 90Z"/><path class="shape2" d="M48 90 87 24 126 90Z"/><path class="shape" d="M105 90 131 53 158 90Z"/>',
];

/** The inner markup of a card picture for art number n. The shine layer matches the design. */
export function artScene(n: number): string {
  return DESIGN_SCENES[(n - 1) % DESIGN_SCENES.length] + '<rect class="shine" x="0" y="0" width="160" height="90" opacity="0"/>';
}
