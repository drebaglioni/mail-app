/**
 * The only way for pictures on the web to get into the window. The page's
 * security rules block everything else, so that an email can't load anything
 * the user hasn't asked to see.
 */
export const EMAIL_IMAGE_SCHEME = "email-image";

const WEB_PICTURE = /(<img\b[^>]*?\bsrc=["']|\burl\((?:["']|&quot;)?)(?=https?:)/gi;

/** Lets the pictures in cleaned-up HTML load. */
export function allowWebPictures(html: string): string {
  return html.replace(WEB_PICTURE, `$1${EMAIL_IMAGE_SCHEME}:`);
}
