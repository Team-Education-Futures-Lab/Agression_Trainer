// =============================================================================
// FingerprintPrint — the fingerprint "being placed" pixel by pixel (approved).
//
// Used on the Results page: the fingerprint box starts empty; GET DETAILS
// starts this print. The picture is cut into small square cells that appear
// from top to bottom with some randomness, each with a short bright flash,
// behind a red scan line. It ends exactly on the static fingerprint picture,
// then `onDone` fires (Results then opens the Details pages).
// =============================================================================

import { useEffect, useRef } from "react";

/** How long the print takes, and how long the finished print stays before onDone. */
export const PRINT_MS = 1150;
const HOLD_MS = 300;
/** Cell ("pixel") size in page pixels. */
const CELL = 3;
/** Newest cells flash cream before they settle. */
const FLASH_CELLS = 45;

export function FingerprintPrint({ src, onDone }: { src: string; onDone?: () => void }) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const doneRef = useRef(onDone);
    useEffect(() => { doneRef.current = onDone; }, [onDone]);

    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        let raf = 0;
        let hold: ReturnType<typeof setTimeout> | undefined;
        let cancelled = false;
        const finish = () => { hold = setTimeout(() => doneRef.current?.(), HOLD_MS); };

        const img = new Image();
        img.src = src;
        img.decode().then(() => {
            if (cancelled) return;
            const cssW = canvas.clientWidth;
            const cssH = canvas.clientHeight;
            // Draw at the real screen resolution (page scale × device pixels).
            const ratio = (canvas.getBoundingClientRect().width / cssW || 1) * (window.devicePixelRatio || 1);
            canvas.width = Math.round(cssW * ratio);
            canvas.height = Math.round(cssH * ratio);
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

            // The finished picture, fitted like the static <img> ("contain", centred).
            const s = Math.min(cssW / img.naturalWidth, cssH / img.naturalHeight);
            const dw = img.naturalWidth * s;
            const dh = img.naturalHeight * s;
            const dx = (cssW - dw) / 2;
            const dy = (cssH - dh) / 2;
            const final = document.createElement("canvas");
            final.width = canvas.width;
            final.height = canvas.height;
            const fctx = final.getContext("2d");
            if (!fctx) { doneRef.current?.(); return; }
            fctx.setTransform(ratio, 0, 0, ratio, 0, 0);
            fctx.drawImage(img, dx, dy, dw, dh);
            const alpha = fctx.getImageData(0, 0, final.width, final.height).data;

            // Cells that contain ink, ordered top → bottom with some jitter.
            const cells: { x: number; y: number; order: number }[] = [];
            for (let y = dy; y < dy + dh; y += CELL) {
                for (let x = dx; x < dx + dw; x += CELL) {
                    const px = Math.min(final.width - 1, Math.round((x + CELL / 2) * ratio));
                    const py = Math.min(final.height - 1, Math.round((y + CELL / 2) * ratio));
                    if (alpha[(py * final.width + px) * 4 + 3] > 20) {
                        cells.push({ x, y, order: (y - dy) / CELL + Math.random() * 8 });
                    }
                }
            }
            cells.sort((a, b) => a.order - b.order);

            const start = performance.now();
            const frame = (now: number) => {
                const p = Math.min(1, (now - start) / PRINT_MS);
                const n = Math.floor(p * cells.length);
                ctx.clearRect(0, 0, cssW, cssH);
                if (p >= 1) {
                    ctx.drawImage(final, 0, 0, final.width, final.height, 0, 0, cssW, cssH);
                    finish();
                    return;
                }
                for (let i = 0; i < n; i++) {
                    const c = cells[i];
                    ctx.drawImage(final, c.x * ratio, c.y * ratio, CELL * ratio, CELL * ratio, c.x, c.y, CELL, CELL);
                    const age = n - i;
                    if (age < FLASH_CELLS) {
                        ctx.fillStyle = `rgba(238,238,204,${0.85 * (1 - age / FLASH_CELLS)})`;
                        ctx.fillRect(c.x, c.y, CELL, CELL);
                    }
                }
                // Red scan line at the print front.
                const front = n > 0 ? cells[n - 1].y : dy;
                ctx.fillStyle = "rgba(227,22,22,0.85)";
                ctx.shadowColor = "rgba(255,71,0,0.9)";
                ctx.shadowBlur = 6;
                ctx.fillRect(dx - 6, front + CELL, dw + 12, 1.5);
                ctx.shadowBlur = 0;
                raf = requestAnimationFrame(frame);
            };
            raf = requestAnimationFrame(frame);
        }).catch(() => doneRef.current?.());

        return () => { cancelled = true; cancelAnimationFrame(raf); clearTimeout(hold); };
    }, [src]);

    return <canvas ref={canvasRef} aria-hidden style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />;
}
