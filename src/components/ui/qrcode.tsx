import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

interface QRCodeCanvasProps {
  value: string;
  size?: number;
  scale?: number;
  margin?: number;
  level?: 'L' | 'M' | 'Q' | 'H';
  className?: string;
}

export function QRCodeCanvas({ value, size = 256, scale, margin = 1, level = 'M', className }: QRCodeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!canvasRef.current) return;

    QRCode.toCanvas(
      canvasRef.current,
      value,
      {
        ...(scale ? { scale } : { width: size }),
        margin,
        errorCorrectionLevel: level,
      },
      (error) => {
        setFailed(!!error);
        if (error) console.error('QR Code generation error:', error);
      }
    );
  }, [value, size, scale, margin, level]);

  return <>
    <canvas ref={canvasRef} className={cn('mx-auto block h-auto! max-w-full shrink-0', className, failed && 'hidden')} />
    {failed && <p role="status">This QR code could not be displayed.</p>}
  </>;
}
