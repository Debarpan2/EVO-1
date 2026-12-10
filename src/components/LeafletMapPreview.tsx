import { useEffect, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { AlertCircle, Compass, Loader2, MapPin, RefreshCw } from "lucide-react";
import type { Language } from "../types/eco";
import type { GeoCoordinates } from "../utils/recyclingMaps";

interface LeafletMapPreviewProps {
  language?: Language;
  coords: GeoCoordinates | null;
  locationLabel?: string;
  heightClassName?: string;
  isActive?: boolean;
}

const DEFAULT_CENTER: [number, number] = [12.9716, 77.5946];
const DEFAULT_ZOOM = 12;
const GPS_ZOOM = 14;

function createPinIcon(isUserGps: boolean): L.DivIcon {
  const ringColor = isUserGps ? "#84CC16" : "#047857";
  return L.divIcon({
    className: "ecosort-osm-marker",
    html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9999px;background:#0C231A;border:2px solid ${ringColor};box-shadow:0 4px 12px rgba(12,35,26,0.35);"><span style="width:10px;height:10px;border-radius:9999px;background:${ringColor};display:block;"></span></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

export function LeafletMapPreview({
  language = "en",
  coords,
  locationLabel,
  heightClassName = "h-[250px] sm:h-[290px]",
  isActive = true,
}: LeafletMapPreviewProps) {
  const isBn = language === "bn";
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const [tileStatus, setTileStatus] = useState<"loading" | "ready" | "error">("loading");
  const loadedTileCountRef = useRef(0);
  const failedTileCountRef = useRef(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const initialCenter: [number, number] = coords
      ? [coords.latitude, coords.longitude]
      : DEFAULT_CENTER;
    const initialZoom = coords ? GPS_ZOOM : DEFAULT_ZOOM;

    const map = L.map(el, {
      center: initialCenter,
      zoom: initialZoom,
      zoomControl: true,
      scrollWheelZoom: false,
      attributionControl: true,
    });

    const tileLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      maxZoom: 19,
    });

    tileLayer.on("loading", () => {
      loadedTileCountRef.current = 0;
      failedTileCountRef.current = 0;
      setTileStatus("loading");
    });

    tileLayer.on("tileload", () => {
      loadedTileCountRef.current += 1;
      setTileStatus("ready");
    });

    tileLayer.on("load", () => {
      if (loadedTileCountRef.current > 0 || failedTileCountRef.current === 0) {
        setTileStatus("ready");
      } else {
        setTileStatus("error");
      }
    });

    tileLayer.on("tileerror", () => {
      failedTileCountRef.current += 1;
      if (loadedTileCountRef.current === 0 && failedTileCountRef.current >= 2) {
        setTileStatus("error");
      }
    });

    tileLayer.addTo(map);
    tileLayerRef.current = tileLayer;

    const marker = L.marker(initialCenter, {
      icon: createPinIcon(Boolean(coords)),
      title: coords ? "Your current location" : "Default city preview",
    }).addTo(map);

    mapRef.current = map;
    markerRef.current = marker;

    const invalidateTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    const settleTimer = window.setTimeout(() => {
      setTileStatus((prev) => (prev === "loading" ? "ready" : prev));
    }, 2400);

    return () => {
      window.clearTimeout(invalidateTimer);
      window.clearTimeout(settleTimer);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;

    const target: [number, number] = coords
      ? [coords.latitude, coords.longitude]
      : DEFAULT_CENTER;
    const zoom = coords ? GPS_ZOOM : DEFAULT_ZOOM;

    map.setView(target, zoom, { animate: true });
    marker.setLatLng(target);
    marker.setIcon(createPinIcon(Boolean(coords)));
  }, [coords]);

  // Recalculate Leaflet container dimensions whenever a kept-alive Centres tab becomes visible again
  useEffect(() => {
    if (!isActive || !mapRef.current) return;
    const rafId = window.requestAnimationFrame(() => {
      mapRef.current?.invalidateSize({ animate: false });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isActive]);

  const handleRetryTiles = () => {
    if (!tileLayerRef.current) return;
    loadedTileCountRef.current = 0;
    failedTileCountRef.current = 0;
    setTileStatus("loading");
    tileLayerRef.current.redraw();
  };

  return (
    <div
      data-testid="leaflet-map-preview"
      className="relative isolate z-0 overflow-hidden rounded-xl border border-[var(--eco-border)] bg-[var(--eco-sage)]"
    >
      {/* Interactive OpenStreetMap Canvas (Zero API Key Required) */}
      <div
        ref={containerRef}
        className={`ecosort-leaflet-map w-full ${heightClassName}`}
        aria-label={isBn ? "ইন্টারেক্টিভ OpenStreetMap এলাকা প্রিভিউ" : "Interactive OpenStreetMap area preview"}
      />

      {/* Genuine Map Tile Loading Indicator */}
      {tileStatus === "loading" && (
        <div
          role="status"
          aria-live="polite"
          data-testid="map-tiles-loading"
          className="pointer-events-none absolute left-14 top-3 z-[400] inline-flex items-center gap-1.5 rounded-lg border border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)]/92 px-2.5 py-1.5 text-[11px] font-medium text-white shadow-sm backdrop-blur-sm"
        >
          <Loader2 className="h-3 w-3 animate-spin text-[#A3E635]" aria-hidden="true" />
          <span>{isBn ? "মানচিত্রের টাইলস লোড হচ্ছে…" : "Loading map tiles…"}</span>
        </div>
      )}

      {/* Recoverable Tile Load Error Notice */}
      {tileStatus === "error" && (
        <div
          role="alert"
          data-testid="map-tiles-error"
          className="absolute left-14 right-3 top-3 z-[410] flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)]/95 px-3 py-2 text-[11px] font-medium text-[var(--eco-warn-text)] shadow-md backdrop-blur-sm"
        >
          <span className="inline-flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {isBn
              ? "মানচিত্রের টাইলস লোড করা যায়নি। নিচের Google Maps লিংকগুলো ব্যবহার করা যাবে।"
              : "Map tiles could not load right now. Google Maps directory links below still work."}
          </span>
          <button
            type="button"
            onClick={handleRetryTiles}
            className="eco-btn inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-warn-border)] bg-[var(--eco-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--eco-warn-text)]"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            {isBn ? "পুনরায় চেষ্টা" : "Retry"}
          </button>
        </div>
      )}

      {/* Subtle Top-Right Active Location Badge */}
      {tileStatus !== "error" && (
        <div className="pointer-events-none absolute right-3 top-3 z-[400] hidden items-center gap-1.5 rounded-lg border border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)]/92 px-2.5 py-1.5 text-[11px] font-medium text-white backdrop-blur-sm sm:flex">
          <Compass className="h-3.5 w-3.5 text-[#A3E635]" aria-hidden="true" />
          <span>
            {locationLabel?.trim()
              ? isBn
                ? `অনুসন্ধান এলাকা: ${locationLabel.trim()}`
                : `Search area: ${locationLabel.trim()}`
              : coords
                ? isBn
                  ? `GPS সক্রিয় (${coords.latitude.toFixed(3)}, ${coords.longitude.toFixed(3)})`
                  : `GPS active (${coords.latitude.toFixed(3)}, ${coords.longitude.toFixed(3)})`
                : isBn
                  ? "OpenStreetMap প্রিভিউ · GPS চালু করুন বা এলাকা লিখুন"
                  : "OpenStreetMap Preview · Enable GPS or enter locality"}
          </span>
        </div>
      )}

      {/* Subtle Bottom Overlay Banner */}
      <div
        data-testid="map-preview-banner"
        className="pointer-events-none absolute inset-x-3 bottom-3 z-[400] flex items-center gap-2 rounded-lg border border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)]/94 px-3.5 py-2 text-xs font-medium text-white shadow-md backdrop-blur-sm"
      >
        <MapPin className="h-3.5 w-3.5 shrink-0 text-[#A3E635]" aria-hidden="true" />
        <span>
          {isBn
            ? "Google Maps-এ কাছাকাছি কেন্দ্র দেখতে নিচের যেকোনো বর্জ্য উপাদানে ক্লিক করুন"
            : "Click any waste category button below to open live recycling centres in Google Maps"}
        </span>
      </div>
    </div>
  );
}

