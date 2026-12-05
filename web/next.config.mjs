const config = {
  output: "export",
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",
  trailingSlash: true,
  devIndicators: false,
  reactStrictMode: true,
  images: { unoptimized: true },
  // Inline the (small) stylesheets into each page so they don't block the
  // first paint behind extra requests.
  experimental: { inlineCss: true },
};
export default config;
