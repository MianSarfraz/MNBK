// Client-side exports with no extra dependencies.
// Excel: SpreadsheetML 2003 workbook (.xls) — opens in Excel / LibreOffice / Google Sheets, multiple sheets, Urdu text intact.

export type Cell = string | number | boolean | null | undefined;
/**
 * A worksheet. The optional fields make it easier to read: a bold title row on top, column widths (characters),
 * a header row (bold, shaded, stays visible when scrolling), bold total rows, and numbers shown with commas.
 */
export type Sheet = { name: string; rows: Cell[][]; title?: string; widths?: number[]; header?: number; bold?: number[] };

function download(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const xmlEscape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    // strip control characters that are invalid in XML 1.0
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

/** Build SpreadsheetML XML. Exported for tests. */
export function spreadsheetXml(sheets: Sheet[]): string {
  const used = new Set<string>();
  const sheetName = (n: string) => {
    const base = n.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet";
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base.slice(0, 28)} ${i}`;
    used.add(name);
    return name;
  };
  const cell = (v: Cell) => {
    if (v == null || v === "") return "<Cell/>";
    if (typeof v === "number" && Number.isFinite(v)) return `<Cell><Data ss:Type="Number">${v}</Data></Cell>`;
    return `<Cell><Data ss:Type="String">${xmlEscape(String(v))}</Data></Cell>`;
  };
  const worksheet = (s: Sheet) => {
    const styled = s.title != null || s.widths != null || s.header != null || s.bold != null;
    const off = s.title != null ? 1 : 0;
    const bold = new Set(s.bold ?? []);
    const cols = styled ? Array.from({ length: Math.max(s.widths?.length ?? 0, ...s.rows.map((r) => r.length)) },
      (_, i) => `<Column ss:StyleID="n"${s.widths?.[i] ? ` ss:Width="${Math.round(s.widths[i]! * 6 + 8)}"` : ""}/>`).join("") : "";
    const rows = s.rows.map((r, i) => {
      const st = i === s.header ? ' ss:StyleID="h"' : bold.has(i) ? ' ss:StyleID="b"' : "";
      return `<Row${st}>${r.map(cell).join("")}</Row>`;
    }).join("");
    const title = s.title != null ? `<Row ss:Height="22" ss:StyleID="t">${cell(s.title)}</Row>` : "";
    const top = s.header != null ? s.header + off + 1 : 0;
    const freeze = top ? `<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>${top}</SplitHorizontal><TopRowBottomPane>${top}</TopRowBottomPane><ActivePane>2</ActivePane></WorksheetOptions>` : "";
    return `<Worksheet ss:Name="${xmlEscape(sheetName(s.name))}"><Table>${cols}${title}${rows}</Table>${freeze}</Worksheet>`;
  };
  const styles = `<Styles><Style ss:ID="n"><NumberFormat ss:Format="#,##0"/></Style>`
    + `<Style ss:ID="t"><Font ss:Bold="1" ss:Size="14"/></Style>`
    + `<Style ss:ID="h"><Font ss:Bold="1"/><Interior ss:Color="#DCE6F1" ss:Pattern="Solid"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1"/></Borders><NumberFormat ss:Format="#,##0"/></Style>`
    + `<Style ss:ID="b"><Font ss:Bold="1"/><Interior ss:Color="#F2F2F2" ss:Pattern="Solid"/><NumberFormat ss:Format="#,##0"/></Style></Styles>`;
  const body = sheets.map(worksheet).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${styles}${body}</Workbook>`;
}

export function downloadExcel(filename: string, sheets: Sheet[]) {
  download(filename.endsWith(".xls") ? filename : `${filename}.xls`, new Blob([spreadsheetXml(sheets)], { type: "application/vnd.ms-excel" }));
}

/** Rows of objects → header row + value rows. */
export function objectsToRows(objs: Record<string, unknown>[]): Cell[][] {
  if (!objs.length) return [["(empty)"]];
  const keys = Array.from(objs.reduce((set, o) => { Object.keys(o).forEach((k) => set.add(k)); return set; }, new Set<string>()));
  return [keys, ...objs.map((o) => keys.map((k) => {
    const v = o[k];
    if (v == null) return null;
    if (typeof v === "object") return JSON.stringify(v);
    return v as Cell;
  }))];
}

export function downloadJson(filename: string, data: unknown) {
  download(filename, new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
}
