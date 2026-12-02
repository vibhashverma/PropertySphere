'use client';
interface Pt { id: string; title: string; latitude: string | null; longitude: string | null }

/**
 * Simple equirectangular marker plot (NO map tiles — no external map provider is integrated yet).
 * Good enough to show relative position of results; labelled as such in the UI.
 */
export function MiniMap({ points, onSelect }: { points: Pt[]; onSelect?: (id: string) => void }) {
  const pts = points.filter((p) => p.latitude && p.longitude).map((p) => ({ ...p, lat: Number(p.latitude), lng: Number(p.longitude) }));
  if (!pts.length) return null;
  const minLat = Math.min(...pts.map((p) => p.lat)), maxLat = Math.max(...pts.map((p) => p.lat));
  const minLng = Math.min(...pts.map((p) => p.lng)), maxLng = Math.max(...pts.map((p) => p.lng));
  const x = (lng: number) => 20 + (maxLng === minLng ? 0.5 : (lng - minLng) / (maxLng - minLng)) * 260;
  const y = (lat: number) => 130 - (maxLat === minLat ? 0.5 : (lat - minLat) / (maxLat - minLat)) * 110;
  return (
    <figure>
      <svg viewBox="0 0 300 150" role="img" aria-label={`Location plot of ${pts.length} results`} className="w-full rounded-md border border-slate-200 bg-sky-50">
        {pts.map((p) => (
          <g key={p.id} onClick={() => onSelect?.(p.id)} className="cursor-pointer">
            <circle cx={x(p.lng)} cy={y(p.lat)} r="6" fill="#1d4ed8" opacity="0.8"><title>{p.title}</title></circle>
          </g>
        ))}
      </svg>
      <figcaption className="mt-1 text-xs text-slate-500">Relative location plot (not a tile map).</figcaption>
    </figure>
  );
}
