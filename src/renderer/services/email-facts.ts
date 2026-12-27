export interface TrackingInfo {
  carrier: string;
  trackingNumber: string;
  url: string;
}

export function detectTrackingNumbers(bodies: string[]): TrackingInfo[] {
  const combined = bodies.map((b) => b.replace(/<[^>]*>/g, " ")).join(" ");
  const results: TrackingInfo[] = [];
  const seen = new Set<string>();

  const addMatch = (carrier: string, num: string, url: string) => {
    if (!seen.has(num)) {
      seen.add(num);
      results.push({ carrier, trackingNumber: num, url });
    }
  };

  // UPS: 1Z + 16 alphanumeric (very distinctive)
  for (const m of combined.matchAll(/\b1Z[A-Z0-9]{16}\b/gi)) {
    addMatch(
      "UPS",
      m[0].toUpperCase(),
      `https://www.ups.com/track?tracknum=${encodeURIComponent(m[0])}`,
    );
  }

  // USPS: distinctive prefixes + 18 digits
  for (const m of combined.matchAll(/\b(?:9400|9205|9270|9261|9202|9407|9303)\d{18}\b/g)) {
    addMatch("USPS", m[0], `https://tools.usps.com/go/TrackConfirmAction?tLabels=${m[0]}`);
  }

  // USPS international: 2 letters + 9 digits + US
  for (const m of combined.matchAll(/\b[A-Z]{2}\d{9}US\b/g)) {
    addMatch("USPS", m[0], `https://tools.usps.com/go/TrackConfirmAction?tLabels=${m[0]}`);
  }

  // FedEx: distinctive prefixes (96 + 20 digits, 61 + 18 digits)
  for (const m of combined.matchAll(/\b(?:96\d{20}|61\d{18})\b/g)) {
    addMatch("FedEx", m[0], `https://www.fedex.com/fedextrack/?trknbr=${m[0]}`);
  }

  // FedEx: 12 or 15 digit numbers only when "FedEx" appears in the email
  if (/fedex/i.test(combined)) {
    for (const m of combined.matchAll(/(?<!\d)\d{12}(?!\d)/g)) {
      addMatch("FedEx", m[0], `https://www.fedex.com/fedextrack/?trknbr=${m[0]}`);
    }
    for (const m of combined.matchAll(/(?<!\d)\d{15}(?!\d)/g)) {
      addMatch("FedEx", m[0], `https://www.fedex.com/fedextrack/?trknbr=${m[0]}`);
    }
  }

  // DHL: 10 digit numbers only when "DHL" appears in the email
  if (/\bDHL\b/i.test(combined)) {
    for (const m of combined.matchAll(/(?<!\d)\d{10}(?!\d)/g)) {
      addMatch(
        "DHL",
        m[0],
        `https://www.dhl.com/us-en/home/tracking/tracking-express.html?submit=1&tracking-id=${m[0]}`,
      );
    }
  }

  // Amazon Logistics: TBA + 12-15 digits
  for (const m of combined.matchAll(/\bTBA\d{12,15}\b/g)) {
    addMatch("Amazon", m[0], `https://www.amazon.com/progress-tracker/package?trackingId=${m[0]}`);
  }

  return results;
}

export function detectUnsubscribeUrl(bodies: string[]): string | null {
  // Search from latest email backwards (most recent unsubscribe link is most relevant)
  for (let i = bodies.length - 1; i >= 0; i--) {
    const body = bodies[i];

    // Match <a> tags where href or link text contains "unsubscribe"
    const linkRegex = /<a\s[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = linkRegex.exec(body)) !== null) {
      const href = match[1];
      const text = match[2].replace(/<[^>]*>/g, "");
      if (/unsubscribe/i.test(href) || /unsubscribe/i.test(text)) {
        if (href.startsWith("http://") || href.startsWith("https://")) {
          return href;
        }
      }
    }
  }
  return null;
}
