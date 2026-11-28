import React, { useEffect, useRef, useState } from "react";
import Cropper, { type Area } from "react-easy-crop";

export type Shape = "whole" | "square" | "circle" | "rect" | "free";

// Area is in pixels of the original file. Points are 0..1 inside that area (freehand only)
export interface CropResult {
  area?: Area;
  points?: [number, number][];
}

interface ShapeCropperProps {
  src: string;
  isVideo: boolean;
  shape: Shape;
  rectAspect: number;
  onChange: (result: CropResult) => void;
}

const videoProps = { muted: true, autoPlay: true, loop: true, playsInline: true };

export const ShapeCropper: React.FC<ShapeCropperProps> = ({ src, isVideo, shape, rectAspect, onChange }) => {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);

  if (shape === "whole") {
    return (
      <div className="h-full rounded-xl bg-panel flex items-center justify-center p-4">
        {isVideo ? (
          <video src={src} {...videoProps} className="max-w-full max-h-full object-contain" />
        ) : (
          <img src={src} alt="Sticker preview" className="max-w-full max-h-full object-contain" />
        )}
      </div>
    );
  }

  if (shape === "free") return <FreehandCropper src={src} isVideo={isVideo} onChange={onChange} />;

  return (
    <div className="relative h-full rounded-xl bg-panel overflow-hidden">
      <Cropper
        image={isVideo ? undefined : src}
        video={isVideo ? src : undefined}
        mediaProps={isVideo ? videoProps : {}}
        crop={crop}
        zoom={zoom}
        aspect={shape === "rect" ? rectAspect : 1}
        cropShape={shape === "circle" ? "round" : "rect"}
        showGrid={false}
        onCropChange={setCrop}
        onZoomChange={setZoom}
        onCropComplete={(_, pixels) => onChange({ area: pixels })}
      />
    </div>
  );
};

// Draw a lasso around the part to keep. Releasing the pointer closes the shape
const FreehandCropper: React.FC<{ src: string; isVideo: boolean; onChange: (r: CropResult) => void }> = ({
  src,
  isVideo,
  onChange,
}) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [path, setPath] = useState<[number, number][]>([]);
  const [drawing, setDrawing] = useState(false);

  useEffect(() => {
    setPath([]);
    onChange({});
  }, [src]);

  // Where the contained media actually sits inside the square box
  const mediaRect = () => {
    const box = boxRef.current!.getBoundingClientRect();
    if (!natural) return null;
    const scale = Math.min(box.width / natural.w, box.height / natural.h);
    const w = natural.w * scale;
    const h = natural.h * scale;
    return { box, scale, x: (box.width - w) / 2, y: (box.height - h) / 2, w, h };
  };

  const toLocal = (e: React.PointerEvent): [number, number] | null => {
    const m = mediaRect();
    if (!m) return null;
    const x = Math.min(Math.max(e.clientX - m.box.left, m.x), m.x + m.w);
    const y = Math.min(Math.max(e.clientY - m.box.top, m.y), m.y + m.h);
    return [x, y];
  };

  const finish = (points: [number, number][]) => {
    const m = mediaRect();
    if (!m || points.length < 3) {
      onChange({});
      return;
    }
    // Box around the lasso in original pixels, points relative to that box
    const xs = points.map((p) => (p[0] - m.x) / m.scale);
    const ys = points.map((p) => (p[1] - m.y) / m.scale);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const width = Math.max(1, Math.max(...xs) - minX);
    const height = Math.max(1, Math.max(...ys) - minY);
    onChange({
      area: { x: minX, y: minY, width, height },
      points: xs.map((x, i) => [(x - minX) / width, (ys[i] - minY) / height]),
    });
  };

  const outline = path.map((p) => p.join(",")).join(" ");

  return (
    <div
      ref={boxRef}
      className="relative h-full rounded-xl bg-panel overflow-hidden touch-none cursor-crosshair select-none"
      onPointerDown={(e) => {
        const p = toLocal(e);
        if (!p) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrawing(true);
        setPath([p]);
      }}
      onPointerMove={(e) => {
        if (!drawing) return;
        const p = toLocal(e);
        const last = path[path.length - 1];
        if (p && (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 3)) setPath([...path, p]);
      }}
      onPointerUp={() => {
        if (!drawing) return;
        setDrawing(false);
        finish(path);
      }}
    >
      {isVideo ? (
        <video
          src={src}
          muted
          playsInline
          onLoadedMetadata={(e) => setNatural({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
          className="w-full h-full object-contain pointer-events-none"
        />
      ) : (
        <img
          src={src}
          alt="Sticker preview"
          draggable={false}
          onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          className="w-full h-full object-contain pointer-events-none"
        />
      )}

      <svg className="absolute inset-0 w-full h-full pointer-events-none">
        {path.length > 2 && !drawing && (
          <path
            d={`M0,0H9999V9999H0Z M${outline.replace(/ /g, " L")}Z`}
            fillRule="evenodd"
            fill="rgba(0,0,0,0.5)"
          />
        )}
        {path.length > 1 && (
          <polyline
            points={drawing ? outline : `${outline} ${path[0].join(",")}`}
            fill="none"
            stroke="#fff"
            strokeWidth={2}
            strokeDasharray={drawing ? "0" : "6 4"}
            strokeLinejoin="round"
          />
        )}
      </svg>

      {path.length === 0 && (
        <p className="absolute inset-x-0 bottom-3 text-center text-[13px] text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)] pointer-events-none">
          Draw around the part you want to keep
        </p>
      )}
    </div>
  );
};
