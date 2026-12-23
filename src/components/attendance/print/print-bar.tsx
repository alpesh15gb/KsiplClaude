"use client";
// The bar at the top of a print page: print or save as PDF, and close. It is hidden on paper.
import * as React from "react";

export function PrintBar({ note }: { note?: string }) {
  return (
    <div className="no-print pbar">
      <div>
        <strong>Ready to print.</strong> In the print window, pick <em>Save as PDF</em> as the printer to get a PDF file.
        {note ? <> {note}</> : null}
      </div>
      <div className="pbar-actions">
        <button type="button" className="pbtn pbtn-primary" onClick={() => window.print()}>Print or save as PDF</button>
        <button type="button" className="pbtn" onClick={() => (window.history.length > 1 ? window.history.back() : window.close())}>Back</button>
      </div>
    </div>
  );
}
