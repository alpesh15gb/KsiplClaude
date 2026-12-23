// Printable attendance reports (A4, saves as PDF from the browser's print window). Plain markup and their own
// stylesheet, so they look the same in dark mode and need no change to the app's shared styles.
import type { ReportDoc, PhotoSheet, PhotoPerson } from "@/lib/services/attendance/report-kit";
import { LEGEND } from "@/lib/services/attendance/report-kit";
import type { Tone } from "@/shared/attendance-report";

export const PRINT_ROW_LIMIT = 6000;

const TONE_CSS: Record<Tone, [string, string]> = {
  present: ["#C6EFCE", "#006100"],
  absent: ["#FFC7CE", "#9C0006"],
  half: ["#FFEB9C", "#9C5700"],
  leave: ["#DDEBF7", "#1F4E78"],
  off: ["#EDEDED", "#595959"],
  duty: ["#FCE4D6", "#C65911"],
  missed: ["#FFF2CC", "#9C0006"],
};

export function PrintStyles({ orientation, dense }: { orientation: "landscape" | "portrait"; dense?: boolean }) {
  const tones = Object.entries(TONE_CSS).map(([t, [bg, fg]]) => `.t-${t}{background:${bg};color:${fg};font-weight:600}`).join("\n");
  const css = `
html,body{background:#fff!important;color:#111!important;color-scheme:light}
.prt{font-family:Inter,"Noto Sans Devanagari",Arial,sans-serif;color:#111;background:#fff;padding:16px;max-width:${orientation === "landscape" ? "1400px" : "820px"};margin:0 auto;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.prt *{box-sizing:border-box}
.pbar{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;background:#FFF4EC;border:1px solid #F7C9A8;border-radius:10px;padding:10px 14px;margin-bottom:16px;font-size:13px;color:#3a2a1f}
.pbar-actions{display:flex;gap:8px}
.pbtn{font:inherit;font-weight:600;border:1px solid #d0d0d0;background:#fff;color:#222;border-radius:8px;padding:8px 14px;cursor:pointer}
.pbtn-primary{background:#F26522;border-color:#F26522;color:#fff}
.rhead{display:flex;justify-content:space-between;gap:16px;align-items:flex-end;border-bottom:2px solid #1F2A44;padding-bottom:6px;margin-bottom:8px}
.rco{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#555;font-weight:600}
.rtitle{font-size:18px;font-weight:700;margin:2px 0 0}
.rlines{font-size:11px;color:#444;text-align:right}
.tiles{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 10px}
.tile{border:1px solid #ccc;border-radius:6px;padding:4px 10px;min-width:84px;background:#fafafa}
.tile b{display:block;font-size:15px}
.tile span{font-size:10px;color:#555}
h2.sh{font-size:13px;margin:14px 0 4px}
table.rt{border-collapse:collapse;width:100%;font-size:${dense ? "8px" : "9.5px"}}
table.rt th{background:#1F2A44;color:#fff;font-weight:600;padding:${dense ? "2px 1px" : "4px 4px"};border:1px solid #9aa3b5;white-space:pre-line;text-align:center;line-height:1.15}
table.rt td{border:1px solid #bfbfbf;padding:${dense ? "2px 1px" : "3px 4px"};vertical-align:middle;line-height:1.2}
table.rt td.c{text-align:center}
table.rt td.n{text-align:right;font-variant-numeric:tabular-nums}
table.rt tr.tot td{background:#F2F2F2;font-weight:700}
table.rt tbody tr:nth-child(even) td:not([class*="t-"]){background:#fbfbfb}
thead{display:table-header-group}
tr{break-inside:avoid}
.foot{font-size:10px;color:#555;margin-top:6px}
.legend{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:10px;margin-top:8px;color:#333}
.legend i{display:inline-block;min-width:26px;text-align:center;font-style:normal;border-radius:3px;padding:1px 3px;margin-right:4px;border:1px solid #ccc}
.signs{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:28px;font-size:11px}
.signs div{border-top:1px solid #333;padding-top:4px;text-align:center}
.toomany{border:1px solid #F7C9A8;background:#FFF4EC;border-radius:8px;padding:12px;font-size:13px}
${tones}
/* photo sheet */
.ppage{border:1px solid #ddd;border-radius:6px;padding:14px;margin-bottom:18px;background:#fff}
.pp-head{display:flex;gap:14px;align-items:stretch;border-bottom:2px solid #1F2A44;padding-bottom:8px;margin-bottom:8px}
.pp-photo{width:96px;height:118px;flex:none;border:1px solid #999;border-radius:4px;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#f0f0f0;font-size:28px;font-weight:700;color:#777}
.pp-photo img{width:100%;height:100%;object-fit:cover}
.pp-info{flex:1;min-width:0}
.pp-name{font-size:17px;font-weight:700;margin:2px 0 4px}
.pp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 16px;font-size:11px}
.pp-grid span{color:#666}
.pp-month{text-align:right;font-size:11px;color:#444;flex:none}
.pp-month b{display:block;font-size:15px;color:#111}
table.cal{border-collapse:collapse;width:100%;table-layout:fixed}
table.cal th{background:#1F2A44;color:#fff;font-size:10px;padding:3px;border:1px solid #9aa3b5}
table.cal td{border:1px solid #bfbfbf;height:74px;vertical-align:top;padding:2px 3px;font-size:9px;position:relative}
table.cal td.empty{background:#f7f7f7}
.cd{font-size:10px;font-weight:700;color:#333}
.cc{display:block;text-align:center;font-size:13px;font-weight:700;border-radius:3px;margin:2px 0;padding:1px 0}
.ct{display:block;text-align:center;line-height:1.25;color:#333}
.cl{position:absolute;top:2px;right:3px;font-size:8px;font-weight:700;color:#9C5700}
.cf{position:absolute;top:2px;right:3px;font-size:8px;color:#1F4E78}
.ptot{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px;margin-top:8px}
.ptot div{border:1px solid #ccc;border-radius:4px;padding:3px 6px;font-size:10px}
.ptot b{display:block;font-size:13px}
.premarks{margin-top:8px;font-size:10px;color:#444;border:1px solid #ccc;border-radius:4px;height:34px;padding:3px 6px}
@page{size:A4 ${orientation};margin:${orientation === "landscape" ? "8mm" : "9mm"}}
@media print{
  .no-print{display:none!important}
  .prt{padding:0;max-width:none}
  .ppage{border:0;border-radius:0;padding:0;margin:0;break-after:page;page-break-after:always}
  .ppage:last-of-type{break-after:auto;page-break-after:auto}
  table.cal td{height:${orientation === "portrait" ? "92px" : "64px"}}
}`;
  return <style dangerouslySetInnerHTML={{ __html: css }} />;
}

function Legend() {
  return (
    <div className="legend">
      {LEGEND.map((l) => (
        <span key={l.code}><i className={`t-${l.tone}`}>{l.code}</i>{l.label}</span>
      ))}
    </div>
  );
}

export function ReportPrint({ doc }: { doc: ReportDoc }) {
  const rows = doc.sheets.reduce((s, sh) => s + sh.rows.length, 0);
  return (
    <>
      <div className="rhead">
        <div>
          <div className="rco">{doc.company}</div>
          <h1 className="rtitle">{doc.title}</h1>
        </div>
        <div className="rlines">{doc.lines.map((l) => <div key={l}>{l}</div>)}</div>
      </div>
      {doc.tiles.length ? (
        <div className="tiles">
          {doc.tiles.map((t) => (
            <div key={t.label} className={`tile${t.tone ? ` t-${t.tone}` : ""}`}><b>{t.value}</b><span>{t.label}</span></div>
          ))}
        </div>
      ) : null}
      {rows > PRINT_ROW_LIMIT ? (
        <p className="toomany">
          This report has {rows.toLocaleString("en-IN")} rows, which is too many to print well. Download it as Excel, or pick a branch,
          a department or a shorter period.
        </p>
      ) : (
        doc.sheets.map((s) => (
          <section key={s.name}>
            {doc.sheets.length > 1 ? <h2 className="sh">{s.name}</h2> : null}
            {s.rows.length ? (
              <table className="rt">
                <thead>
                  <tr>{s.columns.map((c, i) => <th key={i}>{c.header}</th>)}</tr>
                </thead>
                <tbody>
                  {s.rows.map((r, ri) => (
                    <tr key={ri}>
                      {s.columns.map((c, ci) => {
                        const tone = s.tones?.[ri]?.[ci];
                        const align = c.kind === "int" || c.kind === "decimal" ? "n" : c.kind === "center" ? "c" : "";
                        return <td key={ci} className={[tone ? `t-${tone} c` : align].filter(Boolean).join(" ") || undefined}>{r[ci] ?? ""}</td>;
                      })}
                    </tr>
                  ))}
                  {s.totals ? (
                    <tr className="tot">
                      {s.columns.map((c, ci) => <td key={ci} className={c.kind === "int" || c.kind === "decimal" ? "n" : c.kind === "center" ? "c" : undefined}>{s.totals![ci] ?? ""}</td>)}
                    </tr>
                  ) : null}
                </tbody>
              </table>
            ) : (
              <p className="foot">Nothing to show for these dates.</p>
            )}
            {s.footer?.map((f) => <p key={f} className="foot">{f}</p>)}
          </section>
        ))
      )}
      {doc.legend ? <Legend /> : null}
      {doc.signatures ? (
        <div className="signs">{doc.signatures.map((s) => <div key={s}>{s}</div>)}</div>
      ) : null}
    </>
  );
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function PhotoPage({ p, sheet }: { p: PhotoPerson; sheet: PhotoSheet }) {
  return (
    <section className="ppage">
      <div className="pp-head">
        <div className="pp-photo">
          {p.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.photoUrl} alt={p.name} loading="eager" />
          ) : (
            initials(p.name)
          )}
        </div>
        <div className="pp-info">
          <div className="rco">{sheet.company}</div>
          <div className="pp-name">{p.name}</div>
          <div className="pp-grid">
            <div><span>Code </span>{p.code}</div>
            <div><span>Machine ID </span>{p.biometricCode ?? "–"}</div>
            <div><span>Designation </span>{p.designation || "–"}</div>
            <div><span>Department </span>{p.department || "–"}</div>
            <div><span>Site </span>{p.branch || "–"}</div>
            <div><span>Joined </span>{p.joined ?? "–"}</div>
            <div style={{ gridColumn: "1 / -1" }}><span>Shift </span>{p.shifts || "–"}</div>
          </div>
        </div>
        <div className="pp-month">Monthly attendance<b>{sheet.monthLabel}</b></div>
      </div>
      <table className="cal">
        <thead>
          <tr>{WEEK.map((d) => <th key={d}>{d}</th>)}</tr>
        </thead>
        <tbody>
          {p.weeks.map((row, i) => (
            <tr key={i}>
              {row.map((c, j) =>
                c ? (
                  <td key={j}>
                    <span className="cd">{c.day}</span>
                    {c.late ? <span className="cl">LATE</span> : c.fixed ? <span className="cf">fixed</span> : null}
                    {c.code ? <span className={`cc${c.tone ? ` t-${c.tone}` : ""}`}>{c.code}</span> : <span className="cc">{c.future ? "" : "·"}</span>}
                    {c.inAt || c.outAt ? <span className="ct">{c.inAt || "–"} – {c.outAt || "–"}</span> : null}
                    {c.hours ? <span className="ct">{c.hours} h</span> : null}
                  </td>
                ) : (
                  <td key={j} className="empty" />
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ptot">
        {p.totals.map((t) => (
          <div key={t.label} className={t.tone ? `t-${t.tone}` : undefined}><b>{t.value}</b>{t.label}</div>
        ))}
      </div>
      <Legend />
      <div className="premarks">Remarks</div>
      <div className="signs">
        <div>Employee</div>
        <div>Site in-charge</div>
        <div>HR</div>
      </div>
      <p className="foot">Made on {sheet.madeOn}. Times are first in and last out. Hours are hours worked.</p>
    </section>
  );
}

export function PhotoSheetPrint({ sheet }: { sheet: PhotoSheet }) {
  if (!sheet.people.length) return <p className="toomany">No one matches these choices for {sheet.monthLabel}.</p>;
  return <>{sheet.people.map((p) => <PhotoPage key={p.id} p={p} sheet={sheet} />)}</>;
}
