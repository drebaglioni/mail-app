import { isIP } from "net";
import { net, protocol } from "electron";
import { EMAIL_IMAGE_SCHEME } from "../../shared/email-image";

/** Leaves out the user's own computer and network, which no email should reach. */
export function isWebPicture(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol: scheme, hostname } = new URL(address);
  return (
    /^https?:$/.test(scheme) &&
    hostname.includes(".") &&
    isIP(hostname) === 0 &&
    !/\.(?:local|localhost)$/.test(hostname)
  );
}

/** Loads the pictures the user asked to see, telling the sender as little as possible. */
export function serveEmailImages(): void {
  protocol.handle(EMAIL_IMAGE_SCHEME, async ({ url }) => {
    const address = url.slice(EMAIL_IMAGE_SCHEME.length + 1);
    if (!isWebPicture(address)) return new Response(null, { status: 400 });
    try {
      const response = await net.fetch(address, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      const isPicture = response.headers.get("content-type")?.startsWith("image/");
      return isPicture ? response : new Response(null, { status: 415 });
    } catch {
      // Offline, or a server that is gone: shown like any other missing picture
      return Response.error();
    }
  });
}
