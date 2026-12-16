import type { NextConfig } from 'next';

const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

const config: NextConfig = {
  poweredByHeader: false,
  transpilePackages: ['@hookflow/config'],
  // The browser only ever talks to this app, so session cookies stay on one origin.
  // The address is fixed at build time.
  rewrites: () => Promise.resolve([{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }]),
};

export default config;
