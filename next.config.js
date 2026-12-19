module.exports = {
  experimental: {
    serverActions: {
      allowedOrigins: process.env.CODESPACES ? ['localhost:3000', '*.app.github.dev'] : [],
    },
  },
};
