/**
 * Konversi angka ke angka Romawi (1 -> I, 16 -> XVI, 40 -> XL, dst).
 * Dipakai untuk penomoran group di BV, RAB, Excel, dan PDF.
 */
function toRoman(value) {
  const n = Math.max(1, Math.floor(Number(value) || 0));
  if (n > 3999) return String(n);
  const table = [
    [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
    [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
    [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
  ];
  let rest = n;
  let out = "";
  for (const [amount, symbol] of table) {
    while (rest >= amount) {
      out += symbol;
      rest -= amount;
    }
  }
  return out;
}

module.exports = { toRoman };
