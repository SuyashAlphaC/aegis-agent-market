const config = {
  output: "export",
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",
  trailingSlash: true,
  devIndicators: false,
  reactStrictMode: true,
  images: { unoptimized: true },
};
export default config;
