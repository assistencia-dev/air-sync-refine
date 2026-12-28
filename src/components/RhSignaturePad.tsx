import { useRef, useState, type PointerEvent } from "react";

type Props = {
  label: string;
  description?: string;
  onChange: (signatureData: string | null) => void;
  disabled?: boolean;
};

export function RhSignaturePad({ label, description, onChange, disabled = false }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  const point = (event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height),
    };
  };

  const begin = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const current = point(event);
    if (!canvas || !context || !current) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    context.strokeStyle = "#123b5a";
    context.fillStyle = "#123b5a";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(current.x, current.y);
    context.lineTo(current.x + 0.1, current.y + 0.1);
    context.stroke();
    drawingRef.current = true;
    setHasInk(true);
  };

  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || disabled) return;
    const context = canvasRef.current?.getContext("2d");
    const current = point(event);
    if (!context || !current) return;
    event.preventDefault();
    context.lineTo(current.x, current.y);
    context.stroke();
  };

  const finish = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    event.preventDefault();
    drawingRef.current = false;
    const canvas = canvasRef.current;
    if (canvas) onChange(canvas.toDataURL("image/png"));
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || disabled) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    drawingRef.current = false;
    setHasInk(false);
    onChange(null);
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-3">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-black text-slate-800">{label}</p>
          {description && <p className="mt-1 text-[11px] leading-5 text-slate-500">{description}</p>}
        </div>
        <button type="button" onClick={clear} disabled={disabled || !hasInk}
          className="min-h-8 rounded-lg border border-slate-200 px-2.5 text-[10px] font-bold text-slate-500 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">
          Limpar
        </button>
      </div>
      <div className="overflow-hidden rounded-xl border border-dashed border-slate-300 bg-slate-50">
        <canvas
          ref={canvasRef}
          width={960}
          height={220}
          aria-label={label}
          aria-description={description}
          className={"block h-[118px] w-full touch-none " + (disabled ? "cursor-not-allowed opacity-60" : "cursor-crosshair")}
          onPointerDown={begin}
          onPointerMove={move}
          onPointerUp={finish}
          onPointerCancel={finish}
          onLostPointerCapture={finish}
        />
      </div>
      <p className="mt-1.5 text-[10px] text-slate-400">Assine com o dedo, caneta ou mouse.</p>
    </section>
  );
}
