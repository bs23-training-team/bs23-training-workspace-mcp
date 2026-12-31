"use client";

import { useRef, useState } from "react";
import { Avatar, Button } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import type { Result } from "@/lib/result";

const MAX_SIDE = 256;
const MAX_BYTES = 60 * 1024; // the API's limit (MAX_PHOTO_BYTES)

/** Draws the picture at most 256 px wide or high and returns it as a JPEG data URL under the API's size limit. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#fff"; // a transparent PNG becomes white in a JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.85, 0.7, 0.5, 0.35]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if ((url.length - url.indexOf(",") - 1) * 0.75 <= MAX_BYTES) return url;
  }
  throw new Error("too big");
}

/**
 * The picture of the signed-in account with "Change photo" and "Remove", for a PM and for a user. The caller gives the two API calls;
 * `onChanged` gets the new answer so the page can show it.
 */
export function PhotoPicker<T>({
  name,
  src,
  save,
  remove,
  onChanged,
}: {
  name: string;
  src: string | null;
  save: (dataUrl: string) => Promise<Result<T>>;
  remove: () => Promise<Result<T>>;
  onChanged: (answer: T) => void;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function finish(call: () => Promise<Result<T>>, done: string) {
    setBusy(true);
    try {
      const r = await call();
      if (r.ok && r.data) {
        onChanged(r.data);
        toast(done, "success");
      } else {
        toast(r.ok ? "Something went wrong. Try again." : r.error, "error");
      }
    } catch {
      toast("This image could not be read. Choose another one.", "error");
    } finally {
      setBusy(false);
    }
  }

  function upload(file: File) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast("Choose a JPG, PNG or WebP image.", "error");
      return;
    }
    void finish(async () => save(await shrink(file)), "Photo saved.");
  }

  return (
    <div className="flex items-center gap-4">
      <Avatar name={name} src={src ?? undefined} size={72} />
      <div className="space-y-1">
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-label="Upload profile picture"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) upload(file);
          }}
        />
        <div className="flex gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? "Uploading…" : "Change photo"}
          </Button>
          {src && (
            <Button variant="secondary" disabled={busy} onClick={() => void finish(remove, "Photo removed.")}>
              Remove
            </Button>
          )}
        </div>
        <p className="text-xs text-muted">JPG, PNG or WebP. It is resized to fit.</p>
      </div>
    </div>
  );
}
