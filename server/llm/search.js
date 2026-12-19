export function sourceUrl(value) {
  try {
    const url = new URL(value);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return null;
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.*|gclid|fbclid|casa_token)$/i.test(key))
        url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return null;
  }
}

export function uniqueSources(sources) {
  const urls = new Set(),
    titles = new Set();
  return sources.filter((source) => {
    const url = (sourceUrl(source.url) ?? source.url).split("#")[0];
    const title = source.title
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    const specific = title.length >= 32 && title.split(" ").length >= 5;
    if (urls.has(url) || (specific && titles.has(title))) return false;
    urls.add(url);
    if (specific) titles.add(title);
    return true;
  });
}

export function extractSources(message) {
  const sources = [];
  for (const annotation of message.annotations ?? []) {
    if (annotation.type !== "url_citation") continue;
    const c = annotation.url_citation;
    const url = sourceUrl(c?.url);
    if (url) {
      sources.push({
        id: crypto.randomUUID(),
        title: typeof c.title === "string" ? c.title : new URL(url).hostname,
        url,
      });
    }
  }
  return uniqueSources(sources);
}
