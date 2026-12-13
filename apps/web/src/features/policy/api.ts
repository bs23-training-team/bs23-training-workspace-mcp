"use client";

// The only place the policy feature calls the API (routes: apps/api/src/modules/policy/README.md).
// Types come from @bs23/contracts. The API decides every rule; the screens only show its answer.

import type {
  ActivePolicyResponse,
  PolicyDraftDetail,
  PolicyVersionSummary,
  UpdatePolicyDraftInput,
} from "@bs23/contracts";
import { ApiError, CSRF_HEADER, request, requestBlob } from "@/lib/api-client";

export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");

/** The published policy, or null when nothing has been published yet. */
export async function getActivePolicy(): Promise<ActivePolicyResponse | null> {
  try {
    return await request<ActivePolicyResponse>("/policy");
  } catch (e) {
    if (e instanceof ApiError && e.status === 404 && e.code === "POLICY_NOT_PUBLISHED") return null;
    throw e;
  }
}

export const listVersions = () => request<PolicyVersionSummary[]>("/policy/versions");
export const getDraft = (id: string) => request<PolicyDraftDetail>(`/policy/drafts/${id}`);
export const updateDraft = (id: string, input: UpdatePolicyDraftInput) =>
  request<PolicyDraftDetail>(`/policy/drafts/${id}`, { method: "PATCH", body: input });
export const publishDraft = (id: string) => request<PolicyVersionSummary>(`/policy/drafts/${id}/publish`, { method: "POST" });
export const activateVersion = (id: string) => request<PolicyVersionSummary>(`/policy/versions/${id}/activate`, { method: "POST" });

/** Saves the original PDF through the browser's download. The API checks that the caller is a PM. */
export async function downloadOriginal(id: string, fileName: string): Promise<void> {
  const blob = await requestBlob(`/policy/versions/${id}/file`);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

type UploadHandle = { promise: Promise<PolicyDraftDetail>; cancel: () => void };

function sendOnce(file: File, onProgress: (percent: number) => void, xhr: XMLHttpRequest) {
  return new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    xhr.open("POST", "/api/policy/drafts"); // same site: the cookies go with it
    xhr.withCredentials = true;
    for (const [name, value] of Object.entries(CSRF_HEADER)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onerror = () => reject(new ApiError("Cannot reach the server. Is the API running?", 0));
    xhr.onabort = () => reject(new ApiError("The upload was cancelled.", 0, "CANCELLED"));
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        /* not JSON: the status decides */
      }
      resolve({ status: xhr.status, body });
    };
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

/**
 * Uploads the PDF with progress. `fetch` cannot report upload progress, so this uses XMLHttpRequest. After a 401 it
 * makes one ordinary authenticated call, which lets the shared client renew the cookies, and then sends the file once more.
 */
export function uploadDraft(file: File, onProgress: (percent: number) => void): UploadHandle {
  let xhr = new XMLHttpRequest();
  let cancelled = false;
  const promise = (async () => {
    let result = await sendOnce(file, onProgress, xhr);
    if (result.status === 401 && !cancelled) {
      await request("/auth/me"); // renews the cookies, or ends the session and throws
      xhr = new XMLHttpRequest();
      result = await sendOnce(file, onProgress, xhr);
    }
    if (result.status >= 200 && result.status < 300) return result.body as PolicyDraftDetail;
    const fields = (result.body ?? {}) as { message?: string | string[]; code?: string };
    const message = Array.isArray(fields.message) ? fields.message.join(" ") : (fields.message ?? `Upload failed (${result.status}).`);
    throw new ApiError(message, result.status, fields.code);
  })();
  return {
    promise,
    cancel: () => {
      cancelled = true;
      xhr.abort();
    },
  };
}
