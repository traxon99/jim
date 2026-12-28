"use client";

import { drawGymCardSvg } from "@/lib/gym-cards/render";
import { useEffect, useState } from "react";

/** The co-op link as a QR code a friend scans from across the bench (issue #976). */
export function CoopQr({ url }: { url: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void drawGymCardSvg("qr", url).then((markup) => {
      if (live) setSvg(markup);
    });
    return () => {
      live = false;
    };
  }, [url]);
  return (
    <div className="mt-3 flex justify-center">
      <div className="h-44 w-44 rounded-tile bg-white p-2">
        {svg && (
          <img
            src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
            alt="QR code for the link"
            draggable={false}
            className="h-full w-full object-contain"
          />
        )}
      </div>
    </div>
  );
}
