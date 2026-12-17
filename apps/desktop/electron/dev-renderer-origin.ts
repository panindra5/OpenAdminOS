export function devRendererOrigin(configured = "http://localhost:5173"): string {
  const url = URL.parse(configured);
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:") ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Set VITE_DEV_SERVER_URL to the local renderer origin, such as http://localhost:5173.");
  }
  return url.origin;
}
