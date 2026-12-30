/** One CSV cell. Text that a spreadsheet would run as a formula (=, +, -, @) gets a leading apostrophe. */
export function csvCell(v: string | number): string {
  let s = String(v);
  if (typeof v === "string" && /^[\s]*[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (rows: (string | number)[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
