/** Senders whose pictures the user always wants to see. */
export function getTrustedRemoteImageSender(senderEmail: string): boolean {
  if (!senderEmail.includes("@")) return false;
  try {
    return window.localStorage.getItem(`exo:remote-images:${senderEmail.toLowerCase()}`) === "true";
  } catch {
    return false;
  }
}

export function trustRemoteImageSender(senderEmail: string): void {
  if (!senderEmail.includes("@")) return;
  try {
    window.localStorage.setItem(`exo:remote-images:${senderEmail.toLowerCase()}`, "true");
  } catch {
    // localStorage can be unavailable in hardened test contexts.
  }
}
