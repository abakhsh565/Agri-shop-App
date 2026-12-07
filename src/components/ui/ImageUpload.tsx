import { useEffect, useRef, useState } from "react";
import { Check, ImagePlus, Loader2, Upload, X } from "lucide-react";
import { uploadImage, type ImageBucket } from "@/lib/storage";
import { useT, tNow } from "@/lib/i18n";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import ImageCrop from "@/components/ui/ImageCrop";

interface ImageUploadProps {
  bucket: ImageBucket;
  value?: string | null;
  onChange: (url: string | null) => void;
  /** "circle" for people/logos, "square" for products. */
  shape?: "circle" | "square";
  label?: string;
  /**
   * Tile edge in pixels. Defaults to the 112px block this has always drawn, so every
   * existing call site is unchanged. Small sizes drop the caption (it cannot fit), which
   * is what lets a form put the picture *beside* a field instead of giving it the whole
   * top of the screen.
   */
  size?: number;
  /**
   * `tile` is the square that has always been drawn. `block` is the full-width upload card: the
   * picture slot, the name of the thing being uploaded, a line of state, and an honest sweeping
   * bar while the file is in flight, then a short pop on a check when it lands. Used where the
   * upload is a row of its own rather than a tile beside a label.
   */
  variant?: "tile" | "block";
  /** The block's heading — "Upload logo". Falls back to the picture label. */
  title?: string;
  /** The block's quiet line when idle — what file to choose. */
  hint?: string;
}

/**
 * Reusable image picker that uploads to Supabase Storage and returns the public
 * URL via onChange. Shows a local preview immediately, an uploading spinner,
 * and an error state if the upload fails. Used on Add Product / Employee /
 * Supplier screens so records carry a recognizable image, persisted in the DB.
 *
 * THE PICTURE IS FRAMED BEFORE IT IS SAVED (owner's instruction, 2026-10-30). This used to send
 * whatever came off the camera, and every slot draws its picture with `object-cover` — so a photo
 * taken across a shop counter lost its sides with no way to choose which part. Every screen that
 * carries a picture goes through this one component, so the framing step is wired here once and
 * the product, supplier, customer, employee and shop screens all get it.
 */
export default function ImageUpload({
  bucket,
  value,
  onChange,
  shape = "square",
  label,
  size = 112,
  variant = "tile",
  title,
  hint,
}: ImageUploadProps) {
  const t = useT();
  // The default label used to be the English string "Add photo", so any call site
  // that omitted it showed English to an owner reading Urdu.
  const labelText = label ?? t("common.addPhoto");
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(value ?? null);
  /**
   * The upload is one state, not three booleans.
   *
   * Before this, a failed upload left `error` set while the next successful one set `done`, so
   * the block could show a success tick and the previous failure sentence at the same time. A
   * single union makes "uploading", "uploaded" and "failed" exclusive, and starting a new
   * upload necessarily clears the old refusal.
   */
  type UploadState =
    | { phase: "idle" }
    | { phase: "uploading" }
    | { phase: "done" }
    | { phase: "failed"; message: string };
  const [uploadState, setUpload] = useState<UploadState>({ phase: "idle" });
  const busy = uploadState.phase === "uploading";
  const done = uploadState.phase === "done";
  const error = uploadState.phase === "failed" ? uploadState.message : null;
  const doneTimer = useRef<number | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // The file waiting behind the framing screen; nothing is uploaded until it is confirmed.
  const [framing, setFraming] = useState<File | null>(null);

  const radius = shape === "circle" ? "9999px" : "16px";
  const tiny = size < 72;
  const block = variant === "block";

  useEffect(() => () => {
    if (doneTimer.current) window.clearTimeout(doneTimer.current);
  }, []);

  // There used to be a filled camera badge pinned to the corner of the tile. It said nothing
  // the dashed tile and its caption did not already say — the whole tile is the button — and
  // on a small tile it covered part of the picture. The placeholder is the affordance.

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // The input is cleared straight away so choosing the same file twice still opens the frame.
    if (inputRef.current) inputRef.current.value = "";
    if (!file) return;
    setUpload({ phase: "idle" });
    setFraming(file);
  }

  async function upload(file: File) {
    setFraming(null);
    // Instant local preview while the upload runs.
    const reader = new FileReader();
    reader.onload = (ev) => setPreview(ev.target?.result as string);
    reader.readAsDataURL(file);

    // A previous upload's success timer must not clear THIS upload's spinner when it fires.
    if (doneTimer.current) window.clearTimeout(doneTimer.current);
    setUpload({ phase: "uploading" });
    try {
      const url = await uploadImage(bucket, file);
      setPreview(url);
      onChange(url);
      setUpload({ phase: "done" });
      if (doneTimer.current) window.clearTimeout(doneTimer.current);
      doneTimer.current = window.setTimeout(
        () => setUpload((current) => (current.phase === "done" ? { phase: "idle" } : current)),
        1800,
      );
    } catch {
      // The raw uploader error is not something a shop owner can act on.
      setUpload({ phase: "failed", message: tNow("errors.uploadFailed") });
      setPreview(value ?? null);
      onChange(value ?? null);
    }
  }

  function clear() {
    setPreview(null);
    setUpload({ phase: "idle" });
    setConfirmRemove(false);
    onChange(null);
  }

  return (
    <div className={`flex flex-col gap-2 ${block ? "w-full items-stretch" : "items-center"}`}>
      <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />

      {block ? (
        <div
          data-testid="image-upload-block"
          className="w-full rounded-[var(--radius-card)] p-3 flex items-center gap-3"
          style={{
            background: "var(--surface-2)",
            border: `1.5px ${done ? "solid" : "dashed"} ${done ? "var(--brand-dark)" : "var(--divider)"}`,
            transition: "border-color 180ms ease",
          }}
        >
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="flex items-center gap-3 min-w-0 flex-1 text-start active:opacity-80"
          >
            <span
              className="size-14 rounded-[12px] overflow-hidden flex items-center justify-center shrink-0"
              style={{
                background: "var(--tone-sunken)",
                color: "var(--text-secondary)",
                border: preview ? "none" : "1.5px dashed var(--divider)",
              }}
            >
              {preview ? (
                <img src={preview} alt={labelText} className="w-full h-full object-cover" />
              ) : (
                <ImagePlus size={20} />
              )}
            </span>

            <span className="min-w-0 flex-1">
              <span className="block text-13 font-semibold truncate">{title ?? labelText}</span>
              <span className="block text-11 mt-0.5 truncate" style={{ color: "var(--text-secondary)" }}>
                {busy ? t("common.uploading") : hint ?? t("common.uploadHint")}
              </span>
              {busy && (
                <span className="ds-upload-track mt-2">
                  <span className="ds-upload-bar" />
                </span>
              )}
            </span>
          </button>

          {busy ? (
            <Loader2 size={18} className="animate-spin shrink-0" style={{ color: "var(--text-secondary)" }} />
          ) : done ? (
            <span
              className="ds-upload-done size-7 rounded-full flex items-center justify-center shrink-0"
              style={{ background: "var(--brand-dark)", color: "var(--ink-fg, #fff)" }}
            >
              <Check size={15} strokeWidth={3} />
            </span>
          ) : preview ? (
            // Once there is a logo the upload arrow has nothing to offer: replacing is the block
            // itself (tap the picture or the name). The one remaining action is taking it off,
            // so the same slot becomes a cross instead of a second, orphaned "Remove" line.
            <button
              type="button"
              onClick={() => setConfirmRemove(true)}
              aria-label={`${t("common.remove")} ${labelText}`}
              data-testid="image-upload-remove"
              className="size-9 rounded-full flex items-center justify-center shrink-0 active:opacity-60"
              style={{ background: "var(--tone-sunken)", color: "var(--error)" }}
            >
              <X size={16} />
            </button>
          ) : (
            <Upload size={18} className="shrink-0" style={{ color: "var(--text-tertiary)" }} />
          )}
        </div>
      ) : (
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        className="relative flex items-center justify-center overflow-hidden transition-transform active:scale-95"
        style={{
          width: shape === "circle" ? size - 16 : size,
          height: shape === "circle" ? size - 16 : size,
          borderRadius: radius,
          border: "1.5px dashed var(--divider)",
          background: "var(--surface-2)",
        }}
      >
        {preview ? (
          <img src={preview} alt={labelText} className="w-full h-full object-cover" />
        ) : (
          <div className="flex flex-col items-center gap-1" style={{ color: "var(--text-secondary)" }}>
            <ImagePlus size={tiny ? 18 : 22} />
            {!tiny && <span className="text-11 font-medium">{labelText}</span>}
          </div>
        )}

        {busy && (
          <div className="absolute inset-0 flex items-center justify-center" style={{ background: "rgba(0,0,0,0.45)" }}>
            <Loader2 size={22} className="animate-spin" color="#fff" />
          </div>
        )}

      </button>
      )}

      {preview && !busy && !block && (
        <button
          type="button"
          onClick={() => setConfirmRemove(true)}
          className="flex items-center gap-1 text-11 font-medium"
          style={{ color: "var(--text-secondary)" }}
        >
          <X size={12} /> {t("common.remove")}
        </button>
      )}

      {error && (
        <p className="text-11 text-center" style={{ color: "var(--error)" }}>
          {error}
        </p>
      )}

      {framing && (
        <ImageCrop
          file={framing}
          // The frame is the shape the slot draws. People and logos sit in a circle, which is a
          // square crop; products sit in a square. Either way what is saved is what is seen.
          aspect={1}
          onCancel={() => setFraming(null)}
          onConfirm={(picture) => void upload(picture)}
        />
      )}

      <ConfirmDialog
        open={confirmRemove}
        title={tNow("common.removePhotoQ")}
        message={tNow("common.removePhotoHint")}
        confirmLabel={tNow("common.removePhotoAction")}
        cancelLabel={tNow("common.cancel")}
        destructive
        onConfirm={clear}
        onCancel={() => setConfirmRemove(false)}
      />
    </div>
  );
}
