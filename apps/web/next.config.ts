import type { NextConfig } from 'next';

// A static export: the sandbox server serves these files itself, so one process gives the SEP
// endpoints, the inspector and the hosted interactive pages on one origin.
const config: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
};

export default config;
