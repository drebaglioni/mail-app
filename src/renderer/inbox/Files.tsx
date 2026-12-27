import type { AttachmentMeta } from "../../shared/types";
import {
  formatFileSize,
  isPreviewable,
  useAttachmentActions,
  type ComposeAttachmentItem,
} from "../components/AttachmentList";

/** The files that came with an email. Clicking one opens it if the app can, or saves it. */
export function ReceivedFiles({
  files,
  emailId,
  accountId,
  onPreview,
}: {
  files: AttachmentMeta[];
  emailId: string;
  accountId: string;
  onPreview: (file: AttachmentMeta, data: string) => void;
}) {
  const { downloadingIds, previewingIds, handleDownload, handlePreview } = useAttachmentActions({
    emailId,
    accountId,
    onPreview,
  });
  return (
    <ul className="inbox-files">
      {files.map((file) => {
        const canPreview = isPreviewable(file.mimeType) && !!file.attachmentId;
        return (
          <li key={file.id}>
            <button
              onClick={() => void (canPreview ? handlePreview(file) : handleDownload(file))}
              title={file.filename}
            >
              {file.filename}
            </button>
            <span role="status">
              {previewingIds.has(file.id) ? "Opening…" : formatFileSize(file.size)}
            </span>
            {file.attachmentId && (
              <button
                disabled={downloadingIds.has(file.id)}
                onClick={() => void handleDownload(file)}
                aria-label={`Save ${file.filename}`}
              >
                {downloadingIds.has(file.id) ? "Saving…" : "Save"}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The files going out with an email being written. */
export function FilesToSend({
  files,
  onRemove,
}: {
  files: ComposeAttachmentItem[];
  onRemove: (id: string) => void;
}) {
  if (files.length === 0) return null;
  return (
    <ul className="inbox-files">
      {files.map((file) => (
        <li key={file.id}>
          <b>{file.filename}</b>
          <span>{formatFileSize(file.size)}</span>
          <button onClick={() => onRemove(file.id)} aria-label={`Remove ${file.filename}`}>
            Remove
          </button>
        </li>
      ))}
    </ul>
  );
}
