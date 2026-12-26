"use client";

import { useEffect, useRef, useState } from "react";

const REDUCED = "(prefers-reduced-motion: reduce)";
const DARK = "(prefers-color-scheme: dark)";

/**
 * A silent looping recording of the app, laid over its first frame. The clip
 * downloads only when it is about to be on screen, in the current theme, and
 * pauses off screen. The still stays underneath, so reduced motion, no
 * JavaScript, or a browser that won't autoplay (iOS Low Power Mode) shows that.
 */
export function ScreenClip({
  clip,
  alt,
  className,
}: { clip: string; alt: string; className: string }) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const reduced = window.matchMedia(REDUCED);
    const dark = window.matchMedia(DARK);
    let near = false;
    const update = () => {
      if (reduced.matches) {
        setSrc(null);
      } else if (near) {
        setSrc(`/landing/${clip}-${dark.matches ? "dark" : "light"}.mp4`);
        // Refused in Low Power Mode, where the still is what shows.
        video.current?.play().catch(() => {});
      } else {
        video.current?.pause();
      }
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        near = entry?.isIntersecting ?? false;
        update();
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(node);
    reduced.addEventListener("change", update);
    dark.addEventListener("change", update);
    return () => {
      observer.disconnect();
      reduced.removeEventListener("change", update);
      dark.removeEventListener("change", update);
    };
  }, [clip]);

  const still = { width: 680, height: 1474, loading: "lazy" } as const;
  return (
    <div ref={box} className={`relative overflow-hidden ${className}`}>
      <img
        {...still}
        alt={alt}
        src={`/landing/${clip}-light.webp`}
        className="h-auto w-full dark:hidden"
      />
      <img
        {...still}
        alt={alt}
        src={`/landing/${clip}-dark.webp`}
        className="hidden h-auto w-full dark:block"
      />
      {src && (
        <video
          key={src}
          ref={video}
          src={src}
          autoPlay
          loop
          muted
          playsInline
          disablePictureInPicture
          aria-hidden="true"
          tabIndex={-1}
          onLoadStart={() => setPlaying(false)}
          onPlaying={() => setPlaying(true)}
          className={`pointer-events-none absolute inset-0 h-full w-full ${playing ? "" : "invisible"}`}
        />
      )}
    </div>
  );
}
