"""Tiny SVG diagram helpers (no dependencies). Boxes + arrows clipped to box borders."""
from __future__ import annotations

import html
import math

FONT = "Helvetica, Arial, sans-serif"
PALETTE = {
    "blue": ("#dbeafe", "#1d4ed8"), "green": ("#dcfce7", "#15803d"), "amber": ("#fef3c7", "#b45309"),
    "red": ("#fee2e2", "#b91c1c"), "grey": ("#f1f5f9", "#475569"), "purple": ("#ede9fe", "#6d28d9"), "white": ("#ffffff", "#334155"),
}


class Svg:
    def __init__(self, w: int, h: int, title: str):
        self.w, self.h, self.title = w, h, title
        self.parts: list[str] = []
        self.under: list[str] = []   # edges are painted BEFORE boxes so lines never cross box text
        self.boxes: dict[str, tuple[float, float, float, float]] = {}
        self.labels: list[tuple[float, float, str, str]] = []

    def esc(self, s: str) -> str:
        return html.escape(s, quote=True)

    def text(self, x, y, s, size=12, weight="normal", anchor="middle", fill="#0f172a", style=""):
        self.parts.append(f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" font-weight="{weight}" text-anchor="{anchor}" fill="{fill}" {style}>{self.esc(s)}</text>')

    def box(self, key, x, y, w, h, title, lines=(), color="blue", dashed=False, rx=8, title_size=13):
        fill, stroke = PALETTE[color]
        dash = ' stroke-dasharray="6 4"' if dashed else ""
        self.parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="1.5"{dash}/>')
        n = len(lines)
        ty = y + (h / 2 if not n else 20)
        self.text(x + w / 2, ty + (4 if not n else 0), title, title_size, "bold", fill="#0f172a")
        for i, ln in enumerate(lines):
            self.text(x + w / 2, y + 38 + i * 15, ln, 10.5, fill="#334155")
        self.boxes[key] = (x, y, w, h)

    def _edge_point(self, key, tx, ty):
        x, y, w, h = self.boxes[key]
        cx, cy = x + w / 2, y + h / 2
        dx, dy = tx - cx, ty - cy
        if dx == 0 and dy == 0:
            return cx, cy
        sx = (w / 2) / abs(dx) if dx else math.inf
        sy = (h / 2) / abs(dy) if dy else math.inf
        s = min(sx, sy)
        return cx + dx * s, cy + dy * s

    def arrow(self, a, b, label="", color="#475569", dashed=False, bend=0, both=False, label_dy=-6, label_dx=0, width=1.6):
        ax, ay, aw, ah = self.boxes[a]
        bx, by, bw, bh = self.boxes[b]
        acx, acy, bcx, bcy = ax + aw / 2, ay + ah / 2, bx + bw / 2, by + bh / 2
        # control point for gentle curves (bend perpendicular to the line)
        mx, my = (acx + bcx) / 2, (acy + bcy) / 2
        dx, dy = bcx - acx, bcy - acy
        ln = math.hypot(dx, dy) or 1
        cx, cy = mx - dy / ln * bend, my + dx / ln * bend
        p1 = self._edge_point(a, cx, cy)
        p2 = self._edge_point(b, cx, cy)
        dash = ' stroke-dasharray="6 4"' if dashed else ""
        mk = ' marker-end="url(#ah)"' + (' marker-start="url(#ahs)"' if both else "")
        self.under.append(f'<path d="M{p1[0]:.1f},{p1[1]:.1f} Q{cx:.1f},{cy:.1f} {p2[0]:.1f},{p2[1]:.1f}" fill="none" stroke="{color}" stroke-width="{width}"{dash}{mk}/>')
        if label:
            lx, ly = (p1[0] + 2 * cx + p2[0]) / 4 + label_dx, (p1[1] + 2 * cy + p2[1]) / 4 + label_dy
            self.labels.append((lx, ly, label, color))

    def line(self, x1, y1, x2, y2, color="#475569", dashed=False, arrow=False, width=1.4):
        dash = ' stroke-dasharray="5 4"' if dashed else ""
        mk = ' marker-end="url(#ah)"' if arrow else ""
        self.parts.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{color}" stroke-width="{width}"{dash}{mk}/>')

    def raw(self, s):
        self.parts.append(s)

    def render(self) -> str:
        defs = ('<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
                '<path d="M0,0 L10,5 L0,10 z" fill="#475569"/></marker>'
                '<marker id="ahs" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto">'
                '<path d="M10,0 L0,5 L10,10 z" fill="#475569"/></marker></defs>')
        lab = "".join(
            f'<rect x="{lx - len(t) * 2.9 - 3:.1f}" y="{ly - 10:.1f}" width="{len(t) * 5.8 + 6:.1f}" height="14" rx="2" fill="white" opacity="0.92"/>'
            f'<text x="{lx:.1f}" y="{ly:.1f}" font-family="{FONT}" font-size="10" text-anchor="middle" fill="{c}">{self.esc(t)}</text>' for lx, ly, t, c in self.labels)
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" width="{self.w}" height="{self.h}" role="img" aria-label="{self.esc(self.title)}">'
                f'<rect width="{self.w}" height="{self.h}" fill="white"/>{defs}{"".join(self.under)}{"".join(self.parts)}{lab}</svg>')
