import { useEffect, useRef } from 'react';

/** A picture that is only in memory. Its address is given back when it is gone. */
export function BlobPicture({ blob, className }: { blob: Blob; className?: string }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return <img ref={image} alt="" className={className} />;
}
