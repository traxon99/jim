"use client";

import { lockPageScroll } from "@/components/floating-card";
import { Camera, Download, Gallery, Share, X } from "@/components/icons/solar";
import {
  PHOTO_OVERLAYS,
  PHOTO_OVERLAY_LABELS,
  type PhotoOverlay,
} from "@/components/share-card/photo-overlay-svg";
import { downloadFile } from "@/lib/data-transfer/export-build";
import type { CardExtras } from "@/lib/share-card/build";
import { cardFontCss } from "@/lib/share-card/fonts";
import { CARD_GRADIENTS } from "@/lib/share-card/palette";
import { type WorkoutImageBackground, renderWorkoutImage } from "@/lib/share-card/render";
import { shareImage, shareImageFileName } from "@/lib/share-card/share";
import { type CardExtrasKey, useCardExtras } from "@/lib/share-card/use-card-extras";
import {
  SHARE_CARD_DIMENSIONS,
  SHARE_CARD_SIZES,
  type ShareCardInput,
  type ShareCardModel,
  type ShareCardSize,
  shareCardModel,
} from "@jim/core";
import {
  type AnimationEvent,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

type Overlay = Exclude<PhotoOverlay, "sticker">;

const SIZE_LABELS: Record<ShareCardSize, string> = { story: "Story", square: "Square" };

/** A horizontal drag this far, in CSS px, swaps the overlay. */
const SWIPE_PX = 56;

/** Card and Clear draw one image; the overlay choice only applies to a photo. */
const ONE_IMAGE = ["stats"] as const;

/** The checkerboard behind a transparent sticker. */
const CHECKER: CSSProperties = {
  backgroundColor: "#2c2c2e",
  backgroundImage:
    "linear-gradient(45deg,#3a3a3c 25%,transparent 25%,transparent 75%,#3a3a3c 75%),linear-gradient(45deg,#3a3a3c 25%,transparent 25%,transparent 75%,#3a3a3c 75%)",
  backgroundSize: "20px 20px",
  backgroundPosition: "0 0, 10px 10px",
};

export interface WorkoutPhotoEditorProps extends CardExtrasKey {
  /** The workout card's content, given what the card needs beyond the workout. */
  build: (extras: CardExtras) => ShareCardInput;
  /** Used for the file name. */
  title: string;
  /** Travels with the image where the target app keeps text. */
  text: string;
  onClose: () => void;
}

interface Photo {
  bitmap: ImageBitmap;
  /** For the swatch. */
  url: string;
}

/** One rendered image and its object URL, for the preview and the share. */
interface Rendered {
  key: string;
  blob: Blob;
  url: string;
  /** What it was drawn from: an image of an old photo or model is never shared. */
  model: ShareCardModel;
  photo: Photo | null;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function Swatch({
  label,
  selected,
  onClick,
  children,
  style,
}: {
  label: string;
  selected?: boolean;
  onClick: () => void;
  children?: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className="press flex w-[52px] flex-col items-center gap-1.5 text-[11px] font-medium text-white/70 aria-pressed:text-white"
    >
      <span
        className={`flex h-[52px] w-[52px] items-center justify-center rounded-control bg-white/15 bg-cover bg-center ${
          selected ? "ring-2 ring-white ring-offset-2 ring-offset-black" : ""
        }`}
        style={style}
      >
        {children}
      </span>
      {label}
    </button>
  );
}

/**
 * The finished workout as a picture to share (issue #946): the user's photo
 * with the workout over it, the share card, or the workout alone as a clear
 * sticker. Full screen and black in both themes, like the iOS camera.
 *
 * Every image is drawn ahead of the tap (both overlays, on a photo), so Share
 * opens the sheet inside the tap itself, as iOS requires, and a swipe swaps
 * the overlay at once. The photo is decoded and drawn on the phone; it is
 * never uploaded or kept.
 *
 * A full-screen overlay per docs/PWA.md §2: portaled, page scroll locked,
 * `touch-none` bars, safe areas padded.
 */
export function WorkoutPhotoEditor({
  build,
  title,
  text,
  onClose,
  ...key
}: WorkoutPhotoEditorProps) {
  const extras = useCardExtras(key);
  const [size, setSize] = useState<ShareCardSize>("story");
  const [background, setBackground] = useState<WorkoutImageBackground>("card");
  const [overlay, setOverlay] = useState<Overlay>("stats");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [fontCss, setFontCss] = useState<string | null>(null);
  const [rendered, setRendered] = useState<Rendered[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  // State lags a fast double tap by a render; the ref stops the second one.
  const sharingRef = useRef(false);
  const cameraInput = useRef<HTMLInputElement>(null);
  const libraryInput = useRef<HTMLInputElement>(null);

  // Bodyweight never goes on this image: it has no switch for it.
  const model = useMemo(() => (extras ? shareCardModel(build(extras)) : null), [extras, build]);

  useEffect(() => {
    let cancelled = false;
    void cardFontCss().then((css) => {
      if (!cancelled) setFontCss(css);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // The photo's bitmap and swatch URL live as long as the photo does.
  useEffect(
    () => () => {
      if (!photo) return;
      photo.bitmap.close();
      URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  const keyFor = useCallback(
    (each: Overlay) => `${background}:${size}:${background === "photo" ? each : ""}`,
    [background, size],
  );
  const wanted = background === "photo" ? PHOTO_OVERLAYS : ONE_IMAGE;

  useEffect(() => {
    if (!model || fontCss === null) return;
    let cancelled = false;
    setError(null);
    // Every image settles before any URL is kept or let go, so a failure in
    // one can't strand the other's URL.
    void Promise.allSettled(
      wanted.map((each) =>
        renderWorkoutImage({
          model,
          size,
          background,
          overlay: each,
          photo: photo?.bitmap ?? null,
          fontCss,
        }).then((blob) => ({ each, blob })),
      ),
    ).then((results) => {
      const failed = results.some((result) => result.status === "rejected");
      if (cancelled) return;
      if (failed) {
        setError("Couldn't make the image. Try again.");
        return;
      }
      const made = results.flatMap((result) =>
        result.status === "fulfilled"
          ? [
              {
                key: keyFor(result.value.each),
                blob: result.value.blob,
                url: URL.createObjectURL(result.value.blob),
                model,
                photo,
              },
            ]
          : [],
      );
      setRendered((previous) => {
        for (const item of previous) URL.revokeObjectURL(item.url);
        return made;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [model, size, background, photo, fontCss, keyFor, wanted]);

  // Revoke whatever is left when the editor closes.
  const renderedRef = useRef(rendered);
  renderedRef.current = rendered;
  useEffect(
    () => () => {
      for (const item of renderedRef.current) URL.revokeObjectURL(item.url);
    },
    [],
  );

  const current =
    rendered.find(
      (item) => item.key === keyFor(overlay) && item.model === model && item.photo === photo,
    ) ?? null;
  // While the next image draws, the last one stays up rather than a blank frame.
  const shown = current ?? rendered[0] ?? null;

  async function handleFile(file: File | undefined) {
    if (!file) return;
    try {
      // Older WebKit rejects "from-image" (it only knew "none" and "flipY");
      // its default already turns the photo upright.
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(
        (error: unknown) => {
          if (error instanceof TypeError) return createImageBitmap(file);
          throw error;
        },
      );
      setPhoto({ bitmap, url: URL.createObjectURL(file) });
      setBackground("photo");
    } catch {
      setError("Couldn't open that photo.");
    }
  }

  // Swipe on a photo to change the overlay: the image follows the finger, and
  // a far enough drag lands on the next one (docs/ANIMATION.md rule 14).
  const drag = useRef<{ id: number; x: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const [settling, setSettling] = useState(false);
  const canSwipe = background === "photo" && photo !== null;
  const step = (direction: 1 | -1) => {
    const index = PHOTO_OVERLAYS.indexOf(overlay);
    const next = PHOTO_OVERLAYS[index + direction];
    if (next) setOverlay(next);
    return Boolean(next);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!canSwipe) return;
    drag.current = { id: event.pointerId, x: event.clientX };
    event.currentTarget.setPointerCapture(event.pointerId);
    setSettling(false);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    const moved = event.clientX - drag.current.x;
    // Past the first or last overlay there's nothing to land on: the image
    // gives a little and resists (docs/ANIMATION.md rule 19).
    const index = PHOTO_OVERLAYS.indexOf(overlay);
    const atEnd = !PHOTO_OVERLAYS[index + (moved < 0 ? 1 : -1)];
    setOffset(atEnd ? moved * 0.3 : moved);
  };
  const settle = () => {
    setSettling(!prefersReducedMotion());
    setOffset(0);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    const moved = event.clientX - drag.current.x;
    drag.current = null;
    if (Math.abs(moved) >= SWIPE_PX) step(moved < 0 ? 1 : -1);
    settle();
  };
  const onPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    settle();
  };

  const fileName = (extension: "png" | "jpg") => shareImageFileName(title, key.on, size, extension);
  const extension = current?.blob.type === "image/jpeg" ? "jpg" : "png";

  // Exit: the backdrop fade, with a timeout backstop since iOS can drop animationend.
  const [closing, setClosing] = useState(false);
  const requestClose = useCallback(() => {
    if (prefersReducedMotion()) onClose();
    else setClosing(true);
  }, [onClose]);
  const handleAnimationEnd = (event: AnimationEvent<HTMLElement>) => {
    if (closing && event.target === event.currentTarget) onClose();
  };
  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(onClose, 400);
    return () => clearTimeout(timer);
  }, [closing, onClose]);
  useEffect(() => lockPageScroll(), []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") requestClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [requestClose]);

  async function handleShare() {
    if (!current || sharingRef.current) return;
    sharingRef.current = true;
    setSharing(true);
    setError(null);
    try {
      const outcome = await shareImage(current.blob, fileName(extension), text);
      if (outcome !== "cancelled") requestClose();
    } catch {
      setError("Couldn't share the image. Try again.");
    } finally {
      sharingRef.current = false;
      setSharing(false);
    }
  }

  function handleSave() {
    if (!current) return;
    downloadFile(new File([current.blob], fileName(extension), { type: current.blob.type }));
  }

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  const { width, height } = SHARE_CARD_DIMENSIONS[size];
  const [from, to] = CARD_GRADIENTS[model?.colorKey ?? "default"];

  return createPortal(
    // z-20: a full-screen overlay, above the tab bar and in-flow chrome
    // (docs/PWA.md §4); the rest timer bar (z-10) and the sync slot sit below.
    // Black in both themes, like the iOS camera and photo editor.
    <section
      aria-label="Workout photo"
      data-closing={closing}
      onAnimationEnd={handleAnimationEnd}
      className="sheet-backdrop safe-x fixed inset-0 z-20 flex flex-col overscroll-none bg-black text-white"
      style={{
        paddingTop: "var(--top-inset)",
        paddingBottom: "max(12px, env(safe-area-inset-bottom))",
      }}
    >
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(event) => {
          void handleFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <input
        ref={libraryInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          void handleFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />

      <div className="flex shrink-0 touch-none items-center justify-between gap-2 px-4 py-2">
        <button
          type="button"
          onClick={requestClose}
          aria-label="Close"
          className="press flex h-11 w-11 items-center justify-center rounded-full bg-white/15"
        >
          <X className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
        </button>
        <div className="flex rounded-full bg-white/15 p-[3px] text-[13px] font-semibold">
          {SHARE_CARD_SIZES.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={size === option}
              onClick={() => setSize(option)}
              className={`min-h-11 rounded-full px-4 ${
                size === option ? "bg-white text-black" : "text-white/70"
              }`}
            >
              {SIZE_LABELS[option]}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={handleSave}
          disabled={!current}
          aria-label="Save image"
          className="press flex h-11 w-11 items-center justify-center rounded-full bg-white/15 disabled:opacity-50"
        >
          <Download className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      <div
        className="flex min-h-0 flex-1 touch-none items-center justify-center px-6 py-2"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <div
          className="relative max-h-full max-w-full overflow-hidden rounded-tile"
          style={{
            aspectRatio: `${width} / ${height}`,
            height: size === "story" ? "100%" : undefined,
            width: size === "square" ? "100%" : undefined,
            transform: `translateX(${offset}px)`,
            transition: settling ? "transform 220ms cubic-bezier(0.23, 1, 0.32, 1)" : "none",
            ...(background === "clear" ? CHECKER : { background: "#18181b" }),
          }}
        >
          {shown && (
            <img
              src={shown.url}
              alt={`${model?.title ?? "Workout"} to share`}
              draggable={false}
              className="block h-full w-full select-none"
            />
          )}
        </div>
      </div>

      <div className="flex shrink-0 touch-none flex-col gap-3 px-4 pt-1">
        <div className="-my-2 flex h-11 items-center justify-center">
          {canSwipe &&
            PHOTO_OVERLAYS.map((each) => (
              <button
                key={each}
                type="button"
                aria-label={`${PHOTO_OVERLAY_LABELS[each]} overlay`}
                aria-pressed={overlay === each}
                onClick={() => setOverlay(each)}
                className="flex h-11 w-7 items-center justify-center"
              >
                <span
                  className={`h-1.5 rounded-full transition-[width,background-color] duration-200 motion-reduce:transition-none ${
                    overlay === each ? "w-4 bg-white" : "w-1.5 bg-white/30"
                  }`}
                />
              </button>
            ))}
        </div>

        <div className="flex justify-center gap-3">
          <Swatch label="Camera" onClick={() => cameraInput.current?.click()}>
            <Camera className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
          </Swatch>
          <Swatch label="Library" onClick={() => libraryInput.current?.click()}>
            <Gallery className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
          </Swatch>
          {photo && (
            <Swatch
              label="Photo"
              selected={background === "photo"}
              onClick={() => setBackground("photo")}
              style={{ backgroundImage: `url(${photo.url})` }}
            />
          )}
          <Swatch
            label="Card"
            selected={background === "card"}
            onClick={() => setBackground("card")}
            style={{ backgroundImage: `linear-gradient(160deg, ${from}, ${to})` }}
          />
          <Swatch
            label={PHOTO_OVERLAY_LABELS.sticker}
            selected={background === "clear"}
            onClick={() => setBackground("clear")}
            style={{ ...CHECKER, backgroundSize: "12px 12px", backgroundPosition: "0 0, 6px 6px" }}
          />
        </div>

        {error && (
          <p role="alert" className="allow-pwa-select text-center text-xs text-red-400">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={!current || sharing}
          onClick={() => void handleShare()}
          className="press flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-white text-[17px] font-semibold text-black disabled:opacity-50"
        >
          <Share className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
          {current ? "Share" : "Preparing…"}
        </button>
      </div>
    </section>,
    document.body,
  );
}

/** "Photo" on the finish summary: opens the workout photo editor (issue #946). */
export function WorkoutPhotoButton({
  className,
  children,
  ...editor
}: Omit<WorkoutPhotoEditorProps, "onClose"> & { className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Workout photo"
        data-ripple
        className={className}
      >
        {children}
      </button>
      {open && <WorkoutPhotoEditor {...editor} onClose={() => setOpen(false)} />}
    </>
  );
}
