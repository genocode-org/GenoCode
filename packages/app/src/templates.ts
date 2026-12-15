// What New creature and New kit start from: small files that work, with comments saying how.

/** A new creature: one ball, with one gene. */
export const NEW_CREATURE = `creature New_Creature
// What it is, in a line or two.

gene size = 1 in 0.5..2  // how big it is

shape ball
grow size
lay
`;

/** A new kit: one part, with a gene, for creatures to use. */
export const NEW_KIT = `kit New_Kit
// Parts that many creatures can share. A creature takes them with a use line that names this kit.

// A leaf, as big as the creature asks for.
part leaf(size) {
  gene width = 0.4 in 0.1..1 // how wide it is
  shape ball
  lay { grow (width * size, 0.1, size) }
}
`;
