import type { NextConfig } from 'next';

// Site estático (S3 + CloudFront), como no projeto de referência.
const nextConfig: NextConfig = {
  output: 'export',
  distDir: 'dist',
  trailingSlash: true,
  images: { unoptimized: true },
};
export default nextConfig;
