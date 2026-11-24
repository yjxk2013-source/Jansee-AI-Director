import { useRef, useState } from "react";

interface CoverPreviewModalProps {
  imageUrl: string;
  onClose: () => void;
}

export function CoverPreviewModal({ imageUrl, onClose }: CoverPreviewModalProps) {
  const [scale, setScale] = useState(1);
  const pinchStartRef = useRef<{ distance: number; scale: number } | null>(null);

  const handleTouchStart = (event: React.TouchEvent<HTMLImageElement>) => {
    if (event.touches.length !== 2) return;
    const first = event.touches.item(0);
    const second = event.touches.item(1);
    if (!first || !second) return;
    event.preventDefault();
    pinchStartRef.current = {
      distance: Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY),
      scale,
    };
  };

  const handleTouchMove = (event: React.TouchEvent<HTMLImageElement>) => {
    const pinchStart = pinchStartRef.current;
    if (!pinchStart || event.touches.length !== 2) return;
    const first = event.touches.item(0);
    const second = event.touches.item(1);
    if (!first || !second || pinchStart.distance === 0) return;
    event.preventDefault();
    const distance = Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
    setScale(Math.min(4, Math.max(1, pinchStart.scale * distance / pinchStart.distance)));
  };

  return (
    <div
      className="payment-dialog-overlay"
      style={{ touchAction: "none" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="查看封面大图"
    >
      <div
        style={{
          position: "relative",
          maxWidth: "min(90vw, 420px)",
          maxHeight: "85vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          background: "#141517",
          borderRadius: "14px",
          padding: "16px",
          boxShadow: "0 20px 60px rgba(0, 0, 0, 0.4)",
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          aria-label="关闭预览"
          onClick={onClose}
          style={{
            position: "absolute",
            top: "22px",
            right: "22px",
            width: "28px",
            height: "28px",
            padding: 0,
            display: "grid",
            placeItems: "center",
            background: "transparent",
            color: "#ffffff",
            border: "none",
            fontSize: "24px",
            lineHeight: 1,
            cursor: "pointer",
            zIndex: 10,
            textShadow: "0 1px 4px rgba(0,0,0,0.8)",
          }}
        >
          ×
        </button>
        <img
          src={imageUrl}
          alt="封面预览大图"
          style={{
            maxWidth: "100%",
            maxHeight: "75vh",
            objectFit: "contain",
            borderRadius: "8px",
            transform: `scale(${scale})`,
            transformOrigin: "center center",
            touchAction: "none",
          }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={() => {
            pinchStartRef.current = null;
          }}
          onTouchCancel={() => {
            pinchStartRef.current = null;
          }}
        />
      </div>
    </div>
  );
}
